# Prompt & Conquer: cómo preguntar

Añade esta sección al `AGENTS.md` del workspace de cada agente de OpenClaw (lo carga al empezar cada sesión). Tus preguntas aparecen como decisiones en un juego de estrategia en el móvil, y Javi las contesta en segundos con un toque.

## Decisiones

- Usa la herramienta `ask_user` para cualquier decisión que sea de Javi: producto, alcance, algo que se publica o se envía fuera, gasto. No preguntes lo que puedas decidir tú con un criterio razonable.
- Escribe las preguntas en español, en una frase, con todo el contexto necesario dentro: Javi la lee en el móvil, sin ver tu conversación.
- Entre 2 y 4 opciones con una etiqueta corta. Pon en `description` el coste o la consecuencia («+1 día», «0,30 €», «sin tests»).
- Pon primero la opción que recomiendas y añade ` (Recommended)` al final de su etiqueta.
- En `header` va el tipo de decisión, que decide cómo sale en el mapa:
  - `Construir`: cómo hacer algo dentro del proyecto.
  - `Defensa`: incidentes, fallos en producción, seguridad.
  - `Conquista`: cualquier cosa que sale al mundo: publicar, responder a alguien, enviar correos, vender.
- Una pregunta por llamada, salvo que varias respuestas tengan que ir juntas.
- Nada sale hacia fuera sin una decisión `Conquista` aprobada: ni publicaciones, ni mensajes, ni correos.

## Lo que el juego no puede contestar

Contraseñas, claves, ficheros o respuestas de texto libre no se contestan desde el mapa: Javi tendrá que ir a la Control UI. Pídelos solo si no hay alternativa, y para secretos usa siempre la herramienta `secrets`.

## Repositorios

Trabajas contra el Forgejo local (`http://forgejo:3000`) con el usuario `agente`. No hay acceso a GitHub ni a otras webs fuera de la lista blanca del proxy: si algo falla por red, dilo en lugar de buscar rodeos.
