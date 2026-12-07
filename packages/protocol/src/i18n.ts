/**
 * The game speaks Spanish and English. Copy is written in Spanish in the code
 * (the key) and looked up here for English; `{name}` marks a value filled in.
 * Shared by the client and the bridge (which writes decisions and notices).
 * A string missing here shows in Spanish: better than nothing, and easy to spot.
 */

export type Lang = 'es' | 'en';
export type Params = Record<string, string | number>;

const fill = (s: string, p?: Params) => (p ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in p ? String(p[k]) : m)) : s);

/** `es` in the player's language. */
export function t(lang: Lang, es: string, p?: Params): string {
  return fill(lang === 'en' ? EN[es] ?? es : es, p);
}

/** Whether `es` has an English version (for tests: copy that would stay in Spanish). */
export const translated = (es: string): boolean => es in EN;

export const EN: Record<string, string> = {
  // --- The game's page (index.html) ---
  'Levantando el terreno…': 'Raising the land…',
  '[NUEVO PROYECTO]': '[NEW PROJECT]',
  'Día 1': 'Day 1',
  'Día {n}': 'Day {n}',
  'Construir': 'Build',
  'Explorar': 'Explore',
  'Decisiones': 'Decisions',
  'Cerrar': 'Close',
  'Cancelar': 'Cancel',
  'Guardar': 'Save',
  'Mejorar': 'Improve',
  'Encargar': 'Order',
  'Pasos': 'Steps',
  'Lo que dice el agente': 'What the agent says',
  'Cambios': 'Changes',
  'Ver los cambios': 'See the changes',
  'Abrir en el estudio de edificios': 'Open in the building studio',
  'PUERTO': 'PORT',
  'Cerrar el puerto': 'Close the port',
  'Abrir el puerto de GitHub': 'Open the GitHub port',
  'Cerrar el puerto de GitHub': 'Close the GitHub port',
  'Ver el repo en GitHub': 'See the repo on GitHub',
  'PUERTO DE GITHUB': 'GITHUB PORT',
  'Copia este mundo en tu GitHub': 'Copy this world to your GitHub',
  'Pega aquí los dos.': 'Paste both here.',
  'Conectar': 'Connect',
  'MUNDOS': 'WORLDS',
  'Mundos': 'Worlds',
  'Tus mundos': 'Your worlds',
  'Un mundo nuevo': 'A new world',
  'Nombre (si quieres)': 'Name (optional)',
  'Empieza vacío: un proyecto nuevo, con su repo, su agente y su mapa. Los demás mundos se quedan como están, para volver cuando quieras.':
    'It starts empty: a new project, with its repo, its agent and its map. The other worlds stay as they are, to come back whenever you like.',
  'Fundarlo y viajar': 'Found it and travel',
  'AJUSTES': 'SETTINGS',
  'Ajustes': 'Settings',
  'El juego': 'The game',
  'Idioma': 'Language',
  'Proveedor del modelo': 'Model provider',
  'Modelo': 'Model',
  'Acceso': 'Access',
  'Clave de API (si quieres cambiarla)': 'API key (only to change it)',
  'Clave de API': 'API key',
  '¿Qué construimos?': 'What shall we build?',
  '¿Qué mejoramos de «{name}»?': 'What shall we improve in «{name}»?',
  'Por ejemplo: una página para apuntar la lista de la compra': 'For example: a page to keep the shopping list',
  'Encargo nuevo': 'New order',
  'Decisión pendiente': 'Pending decision',
  'El puerto': 'The port',
  'Puerto de GitHub': 'GitHub port',
  'Responder': 'Answer',
  'Enviar': 'Send',
  'Volver': 'Back',

  // --- Pairing ---
  'Empareja este dispositivo': 'Pair this device',
  'Dispositivo sin emparejar.': 'Unpaired device.',

  // --- Connection, orders (main.ts, backend.ts) ---
  'Conectado con los agentes.': 'Connected to the agents.',
  'Sin conexión con el bridge. Reintentando…': 'No connection to the bridge. Retrying…',
  'La respuesta no llegó al bridge. Vuelve a intentarlo.': "The answer didn't reach the bridge. Try again.",
  'Orden enviada.': 'Order sent.',
  'No hay decisiones pendientes.': 'No pending decisions.',
  'Mejora encargada. El agente te preguntará lo que necesite.': 'Improvement ordered. The agent will ask you what it needs.',
  'Encargo enviado. El agente te preguntará lo que necesite.': 'Order sent. The agent will ask you what it needs.',
  'Falta la clave del modelo: sin ella, el agente no puede trabajar.': "The model's key is missing: without it, the agent can't work.",
  'activo (30 fps máx.)': 'active (30 fps max.)',
  'Los encargos van a agentes de verdad: abre el juego desde el bridge.': 'Orders go to real agents: open the game from the bridge.',
  'El puerto no contesta. Vuelve a intentarlo.': "The port doesn't answer. Try again.",
  'No se pudo abrir el puerto.': "The port couldn't be opened.",
  'No se pudo cerrar el puerto.': "The port couldn't be closed.",
  'El puerto no está disponible.': "The port isn't available.",
  'No se pudo entrar en el puerto.': "Couldn't get into the port.",
  'No se pudieron leer los ajustes.': "The settings couldn't be read.",
  'No se pudo hablar con el bridge.': "Couldn't talk to the bridge.",
  'Este dispositivo se emparejó sin la clave para cifrar: vuelve a escanear el QR del juego.': "This device was paired without the encryption key: scan the game's QR again.",
  'El bridge contestó {status}.': 'The bridge answered {status}.',
  'No se pudo cerrar el puerto de GitHub.': "The GitHub port couldn't be closed.",
  'No se pudo crear el mundo.': "The world couldn't be created.",
  'No se pudo ir a ese mundo.': "Couldn't travel to that world.",
  'El bridge no aceptó el encargo ({status}).': "The bridge didn't accept the order ({status}).",
  'El encargo no llegó al bridge. Vuelve a intentarlo.': "The order didn't reach the bridge. Try again.",

  // --- Map (overlay.ts) ---
  'En el campamento': 'At the camp',
  'El agente te pregunta algo': 'The agent is asking you something',
  'Decisión sobre {name}': 'Decision about {name}',
  'COSTA · SIN PUERTO': 'COAST · NO PORT',
  'PUERTO · ABIERTO': 'PORT · OPEN',
  'PUERTO · PREPARANDO': 'PORT · PREPARING',
  'PUERTO · AVERIADO': 'PORT · BROKEN',
  'PUERTO · SIN NADA QUE MOSTRAR': 'PORT · NOTHING TO SHOW',
  'PASO · SIN DEFENSAS': 'PASS · UNDEFENDED',

  // --- The port's card (port.ts) ---
  'Cada versión nueva de este mundo, copiada también en un repo tuyo de GitHub. Opcional.': 'Every new version of this world, also copied to a GitHub repo of yours. Optional.',
  'Copiando la versión nueva{sha}…': 'Copying the new version{sha}…',
  'No se pudo copiar{sha}: {error} Se vuelve a intentar con el próximo cambio.': "Couldn't copy{sha}: {error} It will try again with the next change.",
  'Copiado en GitHub{sha}.': 'Copied to GitHub{sha}.',
  'Abierto: la próxima versión se copiará en GitHub.': 'Open: the next version will be copied to GitHub.',
  'Aquí no hay puerto': 'There is no port here',
  'La vista previa solo existe con agentes de verdad (el juego servido por el bridge).': 'The preview only exists with real agents (the game served by the bridge).',
  'El puerto está cerrado': 'The port is closed',
  'Ábrelo y cada versión nueva del proyecto se construirá aquí para que la veas y la uses. Solo entran los dispositivos emparejados con el juego.':
    'Open it and every new version of the project will be built here for you to see and use. Only devices paired with the game get in.',
  'Abrir el puerto': 'Open the port',
  'Visitar': 'Visit',
  'Zarpando con la versión nueva{sha}': 'Setting sail with the new version{sha}',
  'Se está construyendo. Mientras, se ve la anterior, si la hay.': "It's being built. Meanwhile, the previous one shows, if there is one.",
  'Versión lista{sha}': 'Version ready{sha}',
  'La aplicación está en marcha.': 'The application is running.',
  'Las páginas están publicadas.': 'The pages are published.',
  'La versión{sha} no arranca': "Version{sha} doesn't start",
  '{error} Se sigue viendo la anterior, si la hay.': '{error} The previous one still shows, if there is one.',
  'Error al construirla.': 'Error building it.',
  'El puerto no sabe qué enseñar': "The port doesn't know what to show",
  'Puerto abierto: el barco zarpa con la versión actual.': 'Port open: the ship sets sail with the current version.',
  'El token se queda en este ordenador, con el juego. El agente nunca lo ve.': 'The token stays on this computer, with the game. The agent never sees it.',
  'El token viaja cifrado: solo el juego, en tu ordenador, puede leerlo. Aun así, en una Wi-Fi que no es tuya, mejor escríbelo en el ordenador.':
    "The token travels encrypted: only the game, on your computer, can read it. Even so, on a Wi-Fi that isn't yours, better type it on the computer.",
  'Este móvil se emparejó sin la clave para cifrar el token: vuelve a escanear el QR del juego, o hazlo en el ordenador.':
    "This phone was paired without the key to encrypt the token: scan the game's QR again, or do it on the computer.",
  'Puerto de GitHub abierto: cada versión nueva se copiará allí.': 'GitHub port open: every new version will be copied there.',
  'Puerto de GitHub cerrado: el juego olvida el token. El repo de GitHub se queda como está.': 'GitHub port closed: the game forgets the token. The GitHub repo stays as it is.',
  'Puerto cerrado: ya no se construye ni se sirve nada. Puedes volver a abrirlo cuando quieras.': 'Port closed: nothing is built or served any more. You can open it again whenever you like.',

  // --- Settings (settings.ts) ---
  '{name} ya tiene clave. Escribe otra solo si quieres cambiarla.': '{name} already has a key. Type another only to change it.',
  '{name} no tiene clave todavía: sin ella, el agente no puede trabajar.': "{name} has no key yet: without it, the agent can't work.",
  ' · sin clave': ' · no key',
  'La clave se queda en este ordenador, con el agente (que la usa para trabajar).': 'The key stays on this computer, with the agent (which uses it to work).',
  'La clave viaja cifrada hasta el ordenador. En una Wi-Fi que no es tuya, mejor escríbela allí.': "The key travels encrypted to the computer. On a Wi-Fi that isn't yours, better type it there.",
  'Este móvil se emparejó sin la clave para cifrar: para escribir claves, vuelve a escanear el QR o hazlo en el ordenador.':
    'This phone was paired without the encryption key: to type keys, scan the QR again or do it on the computer.',
  'Juegas en el ordenador: nada sale de él. Para el móvil, el juego tiene que estar abierto a tu Wi-Fi (PAC_BIND=0.0.0.0 en .env) y se empareja con el QR.':
    "You're playing on the computer: nothing leaves it. For the phone, the game has to be open to your Wi-Fi (PAC_BIND=0.0.0.0 in .env) and pair with the QR.",
  'Juegas por tu Wi-Fi, sin cifrar: en una Wi-Fi compartida, otros podrían ver lo que haces y el token del juego (no tus claves, que van cifradas). Úsalo solo en tu casa.':
    "You're playing over your Wi-Fi, unencrypted: on a shared Wi-Fi, others could see what you do and the game's token (not your keys, which are encrypted). Use it only at home.",
  'Guardado. El agente ya tiene la clave.': 'Saved. The agent has the key now.',
  'Guardado.': 'Saved.',

  // --- Worlds (worlds.ts) ---
  'Aquí estás': "You're here",
  'Viajar': 'Travel',
  'Viajando a «{name}»…': 'Travelling to «{name}»…',
  'Fundando un mundo nuevo…': 'Founding a new world…',
  'No se pudo leer la lista de mundos.': "The list of worlds couldn't be read.",
  'El juego ha cambiado de mundo. Cargando…': 'The game has moved to another world. Loading…',
  'Mundo {n}': 'World {n}',
  // --- HUD, cards (main.ts, module.ts, decisions.ts) ---
  'en reposo: GPU parada': 'idle: GPU stopped',
  '1 agente': '1 agent',
  '{n} agentes': '{n} agents',
  '{done} / {total} modelos': '{done} / {total} models',
  'ACCESO': 'ACCESS',
  'DATOS': 'DATA',
  'PAGOS': 'PAYMENTS',
  'INFRAESTRUCTURA': 'INFRASTRUCTURE',
  'OBRA': 'SITE',
  'Construido.': 'Built.',
  'Planificado.': 'Planned.',
  'En obra.': 'Under construction.',
  'En obra: {done} de {total} pasos hechos.': 'Under construction: {done} of {total} steps done.',
  'Se termina cuando el agente lo da por construido y hay un commit nuevo en el repo.': 'It is finished when the agent says it is built and there is a new commit in the repo.',
  'CONSTRUCCIÓN': 'CONSTRUCTION',
  'DEFENSA': 'DEFENSE',
  'CONQUISTA': 'CONQUEST',
  'RECOMENDADO': 'RECOMMENDED',
  '0 modelos': '0 models',
  '0 agentes': '0 agents',
  'fps ·': 'fps ·',
  'draw calls': 'draw calls',
  'cargando': 'loading',
  'Decidir': 'Decide',
  'Lo que se acordó': 'What was agreed',
  'GitHub': 'GitHub',
  'Español': 'Español',
  'English': 'English',
  'CONSTRUIR': 'BUILD',
  'El agente te hará preguntas hasta que acordéis el plan. Después empieza la obra.': 'The agent will ask you questions until you agree on the plan. Then construction starts.',
  'EMPAREJAR': 'PAIR',
  'Emparejar este dispositivo': 'Pair this device',
  'Este dispositivo no está emparejado': "This device isn't paired",
  'Obra': 'Site',
  'https://github.com/tu-usuario/tu-repo': 'https://github.com/your-user/your-repo',
  'github_pat_…': 'github_pat_…',
};
