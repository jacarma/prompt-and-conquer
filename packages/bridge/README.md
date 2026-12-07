# pac-bridge

Conecta el juego con un agente real. Por un lado habla con el *harness* del agente ([OpenCode](https://opencode.ai), con `opencode serve`: su API HTTP y su flujo de eventos). Por el otro sirve la PWA y un flujo de eventos AG-UI desde el mismo origen.

```
OpenCode ──/event──► opencode.ts ──HarnessEvent──► Translator ──AG-UI + game:*──► EventLog ──SSE──► PWA
         ◄──/session, /question, /permission──  ◄──HarnessCall── Orders, resume ◄── POST /resume, /order ◄──
```

El resto del bridge no sabe de OpenCode: solo ve los tipos de `harness.ts`. Otro harness sería otro adaptador.

## Cómo se traduce

| OpenCode | Harness | AG-UI / juego |
| --- | --- | --- |
| Sesión del encargo (una nueva por encargo) | `unit` | Hilo (`threadId`) y un dron en el mapa |
| `session.status` `busy` | `busy` | `RUN_STARTED` (si no había una abierta) |
| `message.part.updated` de una herramienta | `tool` | `TOOL_CALL_START` / `_END` y la actividad del dron («Escribiendo index.html», «Ejecutando: npm test»…) |
| `todo.updated` | `steps` | El progreso de la obra y el paso en el que está |
| `session.idle` (y `session.error`) | `turn_end` con sus últimas palabras | `RUN_FINISHED` / `RUN_ERROR`; los encargos leen ahí `PLAN:` y `CONSTRUIDO:` |
| `question.asked` | `question` | Una decisión por pregunta, con sus opciones y «Otra respuesta» con texto libre; la que acaba en `(Recomendado)` sale como recomendada y el `header` da el tipo (Construir / Defensa / Conquista) |
| `permission.asked` | `approval` | Una decisión: «Permitir esta vez», «Permitir siempre», «Denegar» |
| `question.replied`/`rejected`, `permission.replied` | `settled` | Desaparece del mapa |
| `GET /question`, `/permission`, `/session/status` al (re)conectar | `pending` | El mapa al día; un turno que terminó mientras el bridge no estaba también termina |

- Las preguntas de un mismo mensaje se contestan juntas; si una se salta, se rechaza el mensaje entero. Cancelar un permiso, o elegir algo que no se ofrecía, lo deniega.
- Aprobaciones y preguntas de un mismo dron salen juntas en un solo `RUN_FINISHED`: AG-UI no admite respuestas parciales.
- Las sesiones que abre el agente (subagentes) cuentan como trabajo de su dron.

## Encargos (`orders.ts`)

El jugador pide algo; aparece la obra y el dron va a ella. El agente pregunta hasta tenerlo claro y termina su turno con `PLAN:`; entonces construye, y solo se termina con `CONSTRUIDO:` **y** un commit nuevo en `main` del repo del proyecto (`git.ts` lo lee, en solo lectura). Si un mensaje no llega, o tras un reinicio el agente ya no está con el encargo, sale una decisión para reintentar o descartar.

## Estado y reinicios

`EventLog` guarda cada evento publicado en `$PAC_DATA_DIR/worlds/<mundo>/events.jsonl` (cada mundo, su historia: ver `worlds.ts`). Un cliente que se conecta recibe el registro entero y reconstruye el mismo mundo con `reduce()`. Si se reconecta, `?since=` le manda solo lo que le falta.

Tras un reinicio, el traductor empieza vacío: `closeStaleRuns()` cierra las decisiones que quedaron abiertas en el registro, y la lista de pendientes de OpenCode levanta otra vez las que siguen abiertas. Qué sesión es de qué dron, y qué turnos se esperaban, se guarda en `opencode.json`.

## Configuración

| Variable | Por defecto | |
| --- | --- | --- |
| `OPENCODE_URL` | `http://opencode:4096` | |
| `OPENCODE_SERVER_PASSWORD` | | La de `opencode serve` (HTTP basic, usuario `opencode`) |
| `PAC_MODEL` | el del servidor | `proveedor/modelo`, p. ej. `deepseek/deepseek-flash` |
| `PAC_UNIT` | `agente` | El dron del mapa |
| `PAC_PLAYER` | `el jugador` | Cómo llama el agente al jugador en sus mensajes |
| `PAC_REPO_DIR` | | Los repos de los mundos (desnudos, `w/<mundo>`), para saber que algo se ha construido |
| `PAC_REPO_URL` | `PAC_REPO_DIR` | Cómo lo ve el agente, para sus mensajes |
| `PAC_DATA_DIR` | `./data` | Mundos (cada uno con su registro de eventos, encargos y sesiones), token, ajuste del estudio |
| `PAC_CTL_DIR` | | Dónde dejar el mundo actual para el contenedor del agente (`world`) |
| `PAC_STATIC_DIR` | | La PWA compilada; sin ella solo se sirve la API |
| `PORT` | `8080` | |
| `HOST` | todas | Dirección en la que escucha la API (en el sandbox, la de `pac-control`) |
| `PAC_TOKEN` | se crea en `$PAC_DATA_DIR/token` | Token de emparejamiento: la API pide `Authorization: Bearer <token>`; la PWA y `backend.json` son públicas |
| `PAC_HOSTS` | | Nombres admitidos además de IPs y `localhost` (los demás reciben 421, contra *DNS rebinding*) |
| `PAC_PUBLIC_URL` | `http://localhost:8080/` | Dónde se abre el juego: el enlace de emparejamiento del log empieza así |
| `PAC_ARCHITECT_URL`, `_MODEL`, `_KEY` | | Un clasificador para el aspecto de los edificios; sin él, palabras clave |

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
```

`test/opencode.test.ts` levanta un OpenCode falso (flujo de eventos y API) para probar el adaptador.

`scripts/e2e.ts` hace un encargo entero contra un bridge de verdad, sin móvil: lo encarga, contesta lo recomendado y lo sigue hasta que se termina.

```sh
PAC_TOKEN=… node --experimental-strip-types packages/bridge/scripts/e2e.ts http://localhost:8080 "Una página con un contador"
```

## Pendiente

- Coste: OpenCode da el coste de cada mensaje (`info.cost`); falta llevarlo al presupuesto del mapa.
- Preguntas con varias respuestas: desde el juego se elige una sola opción.
