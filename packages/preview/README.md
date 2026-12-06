# @pac/preview

El puerto: construye el último `main` del proyecto y lo sirve, para ver y usar lo que han construido los agentes.

- `src/detect.ts`: cómo se ejecuta un proyecto, por sus ficheros (puro, con tests).
- `src/supervisor.ts`: vigila `main` en el repo desnudo (`PREVIEW_REPO`), y por cada commit nuevo lo extrae (`git archive`: sin `.git` ni hooks), instala, construye y arranca. Solo entonces cambia de versión: la anterior sigue sirviendo hasta que la nueva funciona, y si falla, se queda. El producto en `:3000`; el estado (`GET /status`) y la apertura (`POST /enable`) en `:9000`.

Ejecuta código escrito por un agente: solo dentro de su contenedor del sandbox (`infra/sandbox`), sin secretos y con salida solo por el proxy.

```sh
pnpm --filter @pac/preview test
PREVIEW_REPO=/ruta/al/repo.git PREVIEW_ENABLED=1 pnpm --filter @pac/preview start
```
