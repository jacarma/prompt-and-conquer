# pac-bridge

Conecta el juego con agentes reales de [OpenClaw](https://docs.openclaw.ai). Por un lado habla con el Gateway de OpenClaw (WebSocket, protocolo v4). Por el otro sirve la PWA y un flujo de eventos AG-UI desde el mismo origen.

```
OpenClaw Gateway ──chat / agent / session.approval──► Translator ──AG-UI + game:*──► EventLog ──SSE──► PWA
                 ◄────────approval.resolve────────────           ◄────ResumeInput──── POST /resume ◄──
```

## Cómo se traduce

| OpenClaw | AG-UI / juego |
| --- | --- |
| Sesión (`agent:main:main`) | Hilo (`threadId`) y una unidad en el campamento |
| Ejecución (`runId`) | Una o más ejecuciones AG-UI: AG-UI cierra la ejecución en cada interrupción y sigue en otra tras la respuesta |
| `chat` `status`/`delta` | `RUN_STARTED` (si no había una abierta) |
| `chat` `final` / `aborted` / `error` | `RUN_FINISHED` / `RUN_ERROR` |
| `agent` `tool` `start` / `result` | `TOOL_CALL_START` / `TOOL_CALL_END` y la actividad de la unidad («Ejecutando comandos», «Escribiendo código»…) |
| `session.approval` `pending` | Interrupción con las opciones permitidas («Permitir esta vez», «Permitir siempre», «Denegar») |
| `session.approval` `terminal` (resuelta en otro sitio, caducada) | Desaparece del mapa |
| `question.requested` (herramienta `ask_user`) | Una interrupción por pregunta, con sus opciones; la que acaba en `(Recommended)` sale como recomendada y el `header` da el tipo (Construir / Defensa / Conquista) |
| `question.resolved` | Desaparece del mapa |
| Respuesta del jugador | `approval.resolve`: cancelar, o cualquier opción no permitida, se envía como `deny`. `question.resolve`: las preguntas de un mismo `ask_user` se contestan juntas, y si una se salta se cancela el conjunto |

- Aprobaciones y preguntas de un mismo hilo salen juntas en un solo `RUN_FINISHED`: AG-UI no admite respuestas parciales.
- Secretos, formularios, ficheros y texto libre no se contestan desde el juego: sale un aviso (`game:notice`) para contestarlos en la Control UI.
- Si la aprobación afecta a algo que sale del sandbox (publicar, enviar mensajes fuera, pagos), la decisión es de tipo `conquest`.
- Al conectar (y en cada reconexión), el bridge pone el mapa al día con `question.list` y con las aprobaciones pendientes que el Gateway manda al suscribirse (`approvalReplay`).

## Estado y reinicios

`EventLog` guarda cada evento publicado en `$PAC_DATA_DIR/events.jsonl`. Un cliente que se conecta recibe el registro entero y reconstruye el mismo mundo con `reduce()`. Si se reconecta, `Last-Event-ID` le manda solo lo que le falta.

Tras un reinicio, el traductor empieza vacío: `closeStaleRuns()` cierra las decisiones que quedaron abiertas en el registro, y el `approvalReplay` levanta otra vez las que siguen pendientes.

## Identidad y emparejamiento

El Gateway exige que cada cliente firme el reto de conexión con una identidad de dispositivo. La del bridge es una clave Ed25519 que se crea la primera vez en `$PAC_DATA_DIR/device.json`; el `deviceId` es el SHA-256 de la clave pública. Los dispositivos que no llegan por loopback hay que aprobarlos una vez (`openclaw devices approve <requestId>`). Después, el Gateway emite un token de dispositivo que se guarda en `device-token.json`. El handshake, las firmas y las reconexiones son cosa del cliente de referencia `@openclaw/gateway-client`.

## Configuración

| Variable | Por defecto | |
| --- | --- | --- |
| `OPENCLAW_GATEWAY_URL` | `ws://openclaw-gateway:18789` | |
| `OPENCLAW_GATEWAY_TOKEN` | | El `gateway.auth.token` de OpenClaw |
| `PAC_SESSIONS` | `agent:main:main` | Sesiones a seguir, separadas por comas |
| `PAC_DATA_DIR` | `./data` | Registro de eventos, clave y token |
| `PAC_STATIC_DIR` | | La PWA compilada; sin ella solo se sirve la API |
| `PORT` | `8080` | |
| `HOST` | todas | Dirección en la que escucha la API (en el sandbox, la de `pac-control`) |
| `PAC_TOKEN` | se crea en `$PAC_DATA_DIR/token` | Token de emparejamiento: la API pide `Authorization: Bearer <token>`; la PWA y `backend.json` son públicas |
| `PAC_HOSTS` | | Nombres admitidos además de IPs y `localhost` (los demás reciben 421, contra *DNS rebinding*) |
| `PAC_PUBLIC_URL` | `http://localhost:8080/` | Dónde se abre el juego: el enlace de emparejamiento del log empieza así |
| `OPENCLAW_ALLOW_INSECURE_PRIVATE_WS` | | `1` para usar `ws://` con un nombre de contenedor. El cliente de OpenClaw solo acepta `ws://` sin TLS hacia IPs privadas, `.local` o `.ts.net` |

## API

- `GET /events`: Server-Sent Events, un evento AG-UI por mensaje.
- `POST /resume`: un `ResumeInput` en JSON. Solo acepta `application/json`, y el bridge no responde a CORS: así el navegador no deja que otra web abierta apruebe comandos.
- `POST /order`, `GET`/`PUT /buildings.json`: encargos y el ajuste del estudio.
- `GET /backend.json`: `{"backend":"bridge","pairing":true}`. La PWA lo usa para saber que la sirve un bridge.
- Todo lo demás: la PWA.

**Emparejamiento**: todas las rutas de la API piden `Authorization: Bearer <token>` (ver `PAC_TOKEN`). El dispositivo lo recibe una vez con el enlace `#pair=…` del log, lo guarda en su almacenamiento (nunca en una cookie: la vista previa, en otro puerto del mismo host, la recibiría) y lee `/events` con `fetch`, porque `EventSource` no manda cabeceras. Además, solo se atiende a nombres conocidos (`PAC_HOSTS`).

## Desarrollo

```sh
pnpm --filter @pac/bridge test
PAC_STATIC_DIR=../../apps/client/dist OPENCLAW_GATEWAY_URL=ws://127.0.0.1:18789 OPENCLAW_GATEWAY_TOKEN=… pnpm --filter @pac/bridge start
```

Los tests de `gateway.test.ts` levantan un Gateway falso que comprueba la firma del dispositivo igual que OpenClaw.

`pnpm --filter @pac/bridge fake-gateway` levanta otro Gateway falso (`scripts/fake-gateway.ts`) para desarrollar sin OpenClaw. Acepta cualquier cliente y juega una sesión corta: el agente trabaja, pide permiso para un `npm install`, pregunta con `ask_user` y termina. Espera tus respuestas reales.

`scripts/send.ts` manda una orden a una sesión con la identidad del bridge. Hace falta porque OpenClaw solo enseña las aprobaciones de comandos al dispositivo que empezó la ejecución: con una tarea lanzada desde `openclaw agent`, el bridge no las ve y OpenClaw las deniega al momento (`no-approval-route`). Uso en `infra/sandbox/README.md`, paso 9.

## Probado contra OpenClaw 2026.12.2

El 4 de diciembre, en el sandbox, con DeepSeek V4 Flash: emparejamiento, seguimiento de la sesión, una pregunta de `ask_user` contestada desde el mapa y aprobaciones de comandos (`allow-once`) resueltas desde el mapa, que OpenClaw registra como resueltas por el dispositivo del bridge.

## Pendiente

- Encargos: la forma del edificio se adivina por palabras clave; con más modelos del kit se podría afinar.
- El contenido de los eventos `agent` no tiene esquema publicado y se lee con cuidado.
- Coste (`game:cost`): el uso llega en los eventos, pero falta ver de dónde sale el importe en euros.
- Módulos del mapa: hoy no salen de OpenClaw. `ask_user` cubre las decisiones, pero no los edificios; falta decidir de dónde salen.
- Preguntas con `multiSelect`: desde el juego se elige una sola opción.
