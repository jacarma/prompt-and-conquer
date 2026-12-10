# Prompt & Conquer

*English: how to install and play is in [INSTALL.md](INSTALL.md).*

Una interfaz tipo RTS (estrategia en tiempo real), pensada para el móvil, para dirigir agentes de IA que trabajan en tus proyectos reales.

Cada proyecto es una partida. Empieza como tierra virgen: montañas, bosques, un río. Cada módulo que construyen los agentes (landing, auth, API…) aparece como un edificio que va creciendo. Cuando un agente necesita una decisión, sale un marcador sobre el mapa y eliges entre unas pocas opciones en segundos. Los incidentes de producción son fuegos que hay que apagar, y lo comercial es territorio por conquistar al otro lado del río.

La idea es sustituir el scroll infinito por algo igual de rápido en los ratos muertos, pero que deje algo útil detrás.

## Estado

Funciona con agentes reales: [OpenCode](https://opencode.ai) en un sandbox local (`infra/sandbox/`), con cualquier proveedor de modelos. Encargas algo desde el móvil, el agente pregunta, planea y construye, y el edificio solo se termina cuando hay un commit nuevo. Sin agentes, el mapa funciona con un **simulador**. El plan para que otros lo prueben está en [`docs/mvp-plan.md`](docs/mvp-plan.md).

## Arquitectura

```
 backend de agentes            protocolo                       cliente (PWA)
 ┌──────────────────┐   eventos AG-UI + game:*   ┌───────────────────────────────┐
 │ simulador        │ ─────────────────────────► │ store: reduce(estado, evento) │
 │ OpenCode (bridge)│ ◄───────────────────────── │ World3D (Three.js) + overlay  │
 └──────────────────┘   resume (respuestas)      │ tarjeta de decisión           │
                                                 └───────────────────────────────┘
```

- **`packages/protocol`**: el contrato. Un subconjunto de [AG-UI](https://docs.ag-ui.com) (runs, interrupciones con `responseSchema`, eventos `CUSTOM`), los eventos de juego `game:*` y `reduce()`, una proyección pura de eventos a `WorldState`. Si el mapa muestra algo, es porque hay un evento detrás.
- **`packages/simulator`**: escenarios guionizados que hablan AG-UI igual que lo haría un backend real. Las ejecuciones terminan con interrupciones y solo continúan cuando llega el `resume`. `firstWeek` construye la base, pregunta por el login, descubre una comunidad y provoca un incendio en producción.
- **`packages/bridge`**: el adaptador del agente (OpenCode). Traduce sus turnos, herramientas, preguntas y permisos a AG-UI, lleva los encargos (de la obra al edificio terminado) y sirve la PWA con un flujo SSE. Ver su README y `infra/sandbox/` para montarlo aislado.
- **`apps/client`**: PWA con Vite y Three.js. Cámara ortográfica en 3/4, render bajo demanda (se para del todo tras 12 s sin actividad) y overlays en HTML.
  - **El mapa** (`packages/protocol/src/worldgen.ts`) se genera de forma procedural y determinista por semilla: una península de 96×128 casillas cerrada al norte por una cordillera con un único paso, con mar alrededor, río, lagos y bosques. La base empieza en un claro del interior. La costa (puertos: webs públicas, canales de venta) y el paso (defensas) son las salidas al mundo.
  - **El terreno es una sola malla**: las alturas de las casillas se convierten en un campo continuo (`scene/heightfield.ts`) que `delatin` aproxima con los mínimos triángulos posibles, de un color liso cada uno (`scene/landmesh.ts`). **Lo que hay encima va por trozos** de 16×16 casillas, con un `BatchedMesh` por material en cada trozo. Los trozos fuera de cámara se descartan enteros, así que el coste por fotograma depende de lo que se ve y no del tamaño del mapa. Las sombras siguen a la cámara y se apagan con el zoom muy alejado.

### Decisiones de diseño

- **Las casillas de los eventos son relativas a la base.** El backend no necesita saber cómo se generó el mapa.
- **El estado del mundo es una proyección de eventos.** El cliente no inventa nada: si no hay evento, no hay edificio, fuego ni marcador.
- **Las decisiones son interrupciones estándar de AG-UI** (`reason: "input_required"`). Las opciones van como `enum` en el `responseSchema` (para cualquier cliente AG-UI) y con etiquetas en `metadata["game:options"]` (para este juego). Ver `decisionInterrupt()`.
- **No hay respuestas parciales.** AG-UI exige contestar todas las interrupciones abiertas de una ejecución a la vez. `answer()` guarda las respuestas hasta tenerlas todas y solo entonces devuelve el `ResumeInput`.
- **Nada sale hacia fuera sin aprobación.** Las acciones de conquista (publicar, responder, enviar) siempre pasan por una decisión.
- **El backend es intercambiable.** El cliente solo ve eventos AG-UI: simulador o bridge es cosa de `apps/client/src/backend.ts`. Y el bridge solo ve los tipos de `harness.ts`: otro harness sería otro adaptador.

## Uso

Requiere Node ≥ 22.6 y pnpm.

```sh
pnpm install
pnpm dev          # abre la URL que imprime Vite (también accesible desde el móvil en la misma red)
pnpm test         # tests de protocol y simulator (node --test con strip-types)
pnpm typecheck
```

`?speed=4` en la URL reproduce el escenario cuatro veces más rápido.

Con agentes de verdad, el juego lo sirve `packages/bridge`, y la PWA lo detecta sola (ver `infra/sandbox/`). Para probarlo sin agente ni gasto hay un OpenCode falso que juega cada encargo igual: una pregunta, el plan, un permiso, tres pasos y terminado:

```sh
pnpm build
node --experimental-strip-types packages/bridge/scripts/fake-opencode.ts
OPENCODE_URL=http://127.0.0.1:4096 PAC_STATIC_DIR=../../apps/client/dist pnpm --filter @pac/bridge start   # el enlace #pair=… del log
```

`?backend=sim` o `?backend=bridge` fuerzan uno u otro. `PAC_BRIDGE=http://127.0.0.1:8080 pnpm dev` hace de proxy a un bridge local mientras desarrollas el cliente.

## Despliegue

Netlify publica cada push a `main` en https://prompt-and-conquer.netlify.app (configuración en `netlify.toml`). GitHub Actions pasa tests, typecheck y build en cada push y PR.

## Próximos pasos

Ver [`docs/mvp-plan.md`](docs/mvp-plan.md): hitos de MVP1 y lo que viene después.

## Créditos

Modelos 3D: kits de [Kenney](https://www.kenney.nl) (Tower Defense, Nature, Castle, City, Food, Pirate, Watercraft, Car, Train), bajo licencia CC0. Las licencias están en `apps/client/public/models/`.
