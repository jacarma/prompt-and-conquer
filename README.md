# Prompt & Conquer

Una interfaz tipo RTS (estrategia en tiempo real), pensada para el móvil, para dirigir agentes de IA que trabajan en tus proyectos reales.

Cada proyecto es una partida. Empieza como tierra virgen: montañas, bosques, un río. Cada módulo que construyen los agentes (landing, auth, API…) aparece como un edificio que va creciendo. Cuando un agente necesita una decisión, sale un marcador sobre el mapa y eliges entre unas pocas opciones en segundos. Los incidentes de producción son fuegos que hay que apagar, y lo comercial es territorio por conquistar al otro lado del río.

La idea es sustituir el scroll infinito por algo igual de rápido en los ratos muertos, pero que deje algo útil detrás.

## Estado

Primer esqueleto. El mapa 3D funciona con un **simulador** que hace de backend de agentes. Todavía no hay agentes reales.

## Arquitectura

```
 backend de agentes            protocolo                       cliente (PWA)
 ┌──────────────────┐   eventos AG-UI + game:*   ┌───────────────────────────────┐
 │ simulador (hoy)  │ ─────────────────────────► │ store: reduce(estado, evento) │
 │ OpenClaw (luego) │ ◄───────────────────────── │ World3D (Three.js) + overlay  │
 └──────────────────┘   resume (respuestas)      │ tarjeta de decisión           │
                                                 └───────────────────────────────┘
```

- **`packages/protocol`**: el contrato. Un subconjunto de [AG-UI](https://docs.ag-ui.com) (runs, interrupciones con `responseSchema`, eventos `CUSTOM`), los eventos de juego `game:*` y `reduce()`, una proyección pura de eventos a `WorldState`. Si el mapa muestra algo, es porque hay un evento detrás.
- **`packages/simulator`**: escenarios guionizados que hablan AG-UI igual que lo haría un backend real. Las ejecuciones terminan con interrupciones y solo continúan cuando llega el `resume`. `firstWeek` construye la base, pregunta por el login, descubre una comunidad y provoca un incendio en producción.
- **`packages/bridge`**: el adaptador de OpenClaw. Se conecta al Gateway, traduce sus ejecuciones y aprobaciones a AG-UI y sirve la PWA con un flujo SSE. Ver su README y `infra/sandbox/` para montarlo aislado.
- **`apps/client`**: PWA con Vite y Three.js. Cámara ortográfica en 3/4, render bajo demanda (se para del todo tras 12 s sin actividad) y overlays en HTML.
  - **El mapa** (`scene/worldgen.ts`) se genera de forma procedural y determinista por semilla: una península de 96×128 casillas cerrada al norte por una cordillera con un único paso, con mar alrededor, río, lagos y bosques. La base empieza en un claro del interior. La costa (puertos: webs públicas, canales de venta) y el paso (defensas) son las salidas al mundo.
  - **El render va por trozos** de 16×16 casillas, con un `BatchedMesh` por material en cada trozo. Los trozos fuera de cámara se descartan enteros, así que el coste por fotograma depende de lo que se ve y no del tamaño del mapa. Las sombras siguen a la cámara y se apagan con el zoom muy alejado.

### Decisiones de diseño

- **Las casillas de los eventos son relativas a la base.** El backend no necesita saber cómo se generó el mapa.
- **El estado del mundo es una proyección de eventos.** El cliente no inventa nada: si no hay evento, no hay edificio, fuego ni marcador.
- **Las decisiones son interrupciones estándar de AG-UI** (`reason: "input_required"`). Las opciones van como `enum` en el `responseSchema` (para cualquier cliente AG-UI) y con etiquetas en `metadata["game:options"]` (para este juego). Ver `decisionInterrupt()`.
- **No hay respuestas parciales.** AG-UI exige contestar todas las interrupciones abiertas de una ejecución a la vez. `answer()` guarda las respuestas hasta tenerlas todas y solo entonces devuelve el `ResumeInput`.
- **Nada sale hacia fuera sin aprobación.** Las acciones de conquista (publicar, responder, enviar) siempre pasan por una decisión.
- **El backend es intercambiable.** El cliente solo ve eventos AG-UI. Cambiar el simulador por OpenClaw es cosa de `apps/client/src/backend.ts`.

## Uso

Requiere Node ≥ 22.6 y pnpm.

```sh
pnpm install
pnpm dev          # abre la URL que imprime Vite (también accesible desde el móvil en la misma red)
pnpm test         # tests de protocol y simulator (node --test con strip-types)
pnpm typecheck
```

`?speed=4` en la URL reproduce el escenario cuatro veces más rápido.

Con agentes de verdad, el juego lo sirve `packages/bridge`, y la PWA lo detecta sola. Para probarlo sin OpenClaw hay un Gateway falso que juega una sesión corta con una aprobación y una pregunta:

```sh
pnpm build
pnpm --filter @pac/bridge fake-gateway
OPENCLAW_GATEWAY_URL=ws://127.0.0.1:18789 PAC_STATIC_DIR=../../apps/client/dist pnpm --filter @pac/bridge start   # http://localhost:8080
```

`?backend=sim` o `?backend=bridge` fuerzan uno u otro. `PAC_BRIDGE=http://127.0.0.1:8080 pnpm dev` hace de proxy a un bridge local mientras desarrollas el cliente.

## Despliegue

Netlify publica cada push a `main` en https://prompt-and-conquer.netlify.app (configuración en `netlify.toml`). GitHub Actions pasa tests, typecheck y build en cada push y PR.

## Próximos pasos

- [x] Adaptador de OpenClaw: Gateway WebSocket → eventos AG-UI (`packages/bridge`).
- [x] Preguntas de los agentes como decisiones (`ask_user` de OpenClaw + `infra/sandbox/openclaw/AGENTS.md`).
- [x] El cliente habla con el bridge cuando lo sirve uno.
- [ ] Primera prueba de punta a punta con OpenClaw de verdad.
- [ ] Persistir los eventos (Supabase) para poder cerrar la app y volver.
- [ ] Notificaciones push cuando aparece una decisión.
- [ ] Clima ligado a la salud del sistema; ciclo de día y noche.
- [ ] Varias partidas, una por proyecto.

## Créditos

Modelos 3D: [Tower Defense Kit](https://kenney.nl/assets/tower-defense-kit) y [Nature Kit](https://kenney.nl/assets/nature-kit) de [Kenney](https://www.kenney.nl), bajo licencia CC0. Las licencias están en `apps/client/public/models/`.
