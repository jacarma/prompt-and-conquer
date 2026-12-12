import { Simulator } from '@pac/simulator';
import type { SimContext } from '@pac/simulator';
import { generateWorld, nextSite } from '@pac/protocol';
import type { DecisionOption, Design, Tile } from '@pac/protocol';
import type { Backend } from '../backend.ts';
import { currentLang, t } from '../i18n.ts';

/**
 * The tutorial's backend: no server, no agent. It plays what a real bridge
 * would send for an order, the preview port and the GitHub port, from
 * scripts. Everything the player sees is still a projection of events.
 */

/** An order the tutorial offers ready-made: what the agent asks, does and leaves behind. */
export interface Preset {
  id: string;
  text: string;
  name: string;
  design: Design;
  question: string;
  options: DecisionOption[];
  recommended: string;
  steps: string[];
  summary: string;
}

/** The ready-made orders (a function: the copy is in the player's language, chosen at start). */
export function presets(): Preset[] {
  return [
    {
      id: 'bakery',
      text: t('Una web para mi panadería'),
      name: t('Web de la panadería'),
      design: { base: 'shop', emblem: 'baguette', facade: 'none', size: 2 },
      question: t('¿Qué tiene que tener la web?'),
      options: [
        { id: 'menu', label: t('Productos y horario'), detail: t('Lo justo para empezar') },
        { id: 'orders', label: t('Productos, horario y encargos'), detail: t('Los clientes reservan su pan') },
        { id: 'cover', label: t('Solo una portada'), detail: t('Nombre, foto y dirección') },
      ],
      recommended: 'menu',
      steps: [t('Escribir la portada'), t('Añadir los productos'), t('Añadir el horario'), t('Probar en el móvil')],
      summary: t('Una página con los productos del día y el horario, lista para el móvil.'),
    },
    {
      id: 'timer',
      text: t('Un temporizador para hacer pan'),
      name: t('Temporizador de pan'),
      design: { base: 'shop', emblem: 'bread_loaf', facade: 'clock', size: 1 },
      question: t('¿Qué tiempos tiene que contar?'),
      options: [
        { id: 'phases', label: t('Amasado, levado y horno'), detail: t('Una fase detrás de otra') },
        { id: 'one', label: t('Un solo temporizador'), detail: t('Lo más sencillo') },
      ],
      recommended: 'phases',
      steps: [t('Escribir el reloj'), t('Añadir las fases'), t('Avisar con un sonido')],
      summary: t('Un temporizador con las tres fases del pan y un aviso al terminar cada una.'),
    },
    {
      id: 'recipes',
      text: t('Un cuaderno de recetas'),
      name: t('Cuaderno de recetas'),
      design: { base: 'house', emblem: 'books', facade: 'none', size: 2 },
      question: t('¿Dónde se guardan las recetas?'),
      options: [
        { id: 'local', label: t('En el propio móvil'), detail: t('Sin cuentas ni servidor') },
        { id: 'file', label: t('En un fichero para compartir'), detail: t('Se puede pasar a otro móvil') },
      ],
      recommended: 'local',
      steps: [t('Escribir la lista de recetas'), t('Añadir el formulario'), t('Guardar en el móvil')],
      summary: t('Un cuaderno para apuntar recetas que se guardan en el móvil.'),
    },
  ];
}

/** A short fake commit id, from a string (the same every time: the video looks the same). */
const fakeSha = (s: string) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0') + 'a1c3';
};

export const CAMP: Tile = { x: 0, z: 1 };
const DRONE = 'dron-1';

export interface TutorialBackend extends Backend {
  /** What was built last (the preview shows it), if anything. */
  built(): Preset | undefined;
}

export function tutorialBackend(seed: number, base: string): TutorialBackend {
  // One simulator for the agent's work (its runs end in questions) and one for the ports:
  // a port opening while the agent waits for an answer must not end the agent's run.
  // The work's thread is the drone's id: its questions show as a «?» over it.
  const work = new Simulator({ threadId: DRONE });
  const ports = new Simulator({ threadId: 'tutorial-ports' });
  const map = generateWorld({ seed });
  const used: Tile[] = [];
  let busy = false;
  let last: Preset | undefined;
  let head = '';

  const build = (p: Preset, id: string, tile: Tile) => async ({ fact, wait, ask }: SimContext) => {
    fact('game:notice', { message: t('Encargo: «{text}»', { text: p.text }) });
    fact('game:module_planned', { moduleId: id, name: p.name, kind: 'web', tile });
    fact('game:module_progress', { moduleId: id, progress: 0 });
    fact('game:agent_moved', { agentId: DRONE, role: 'builder', tile, activity: t('Leyendo el encargo') });
    await wait(1800);
    fact('game:module_report', { moduleId: id, design: p.design });
    fact('game:cost', { amountEur: 0.01 });
    const choice = await ask({ kind: 'build', moduleId: id, question: p.question, options: p.options, recommended: p.recommended });
    const picked = p.options.find((o) => o.id === choice)?.label ?? p.options[0]!.label;
    fact('game:module_report', { moduleId: id, plan: `${p.text}: ${picked}.` });
    fact('game:notice', { message: t('Empieza la obra: «{name}»', { name: p.name }) });
    for (let i = 0; i < p.steps.length; i++) {
      const steps = p.steps.map((step, j) => ({ step, status: j < i ? 'completed' as const : j === i ? 'in_progress' as const : 'pending' as const }));
      fact('game:module_report', { moduleId: id, steps });
      fact('game:agent_moved', { agentId: DRONE, role: 'builder', tile, activity: p.steps[i]! });
      fact('game:module_progress', { moduleId: id, progress: Math.round(((i + 1) / (p.steps.length + 1)) * 100) });
      fact('game:cost', { amountEur: 0.02 });
      await wait(2200);
    }
    head = fakeSha(id);
    fact('game:module_report', {
      moduleId: id,
      steps: p.steps.map((step) => ({ step, status: 'completed' as const })),
      summary: p.summary,
      changes: [{ id: head.slice(0, 7), message: p.name }],
    });
    fact('game:module_completed', { moduleId: id });
    fact('game:notice', { message: t('«{name}» construido: {summary}', { name: p.name, summary: p.summary }) });
    fact('game:agent_moved', { agentId: DRONE, role: 'builder', tile: CAMP, activity: t('En el campamento') });
    last = p;
    busy = false;
  };

  return {
    on: (l) => {
      const a = work.on(l), b = ports.on(l);
      return () => { a(); b(); };
    },
    resume: (input) => work.resume(input),
    async order(text) {
      if (busy) return t('El dron está trabajando: espera a que termine.');
      const all = presets();
      // Anything typed is built too, as a small shop with its words as the name.
      const p = all.find((x) => x.text === text.trim()) ?? {
        ...all[0]!, id: 'custom', text: text.trim(), name: text.trim().slice(0, 40), design: { base: 'shop', emblem: 'none', facade: 'none', size: 1 } satisfies Design,
      };
      const tile = nextSite(map, used) ?? { x: 3, z: -2 };
      used.push(tile);
      busy = true;
      void work.run(build(p, `obra-${used.length}`, tile));
      return undefined;
    },
    port: {
      frame: true,
      async open() {
        if (!last) return t('Construye algo antes: el puerto enseña lo que hay en el proyecto.');
        void ports.run(async ({ fact, wait }) => {
          fact('game:port', { state: 'building', sha: head, kind: 'static' });
          await wait(3000);
          fact('game:port', { state: 'ready', sha: head, kind: 'static' });
          fact('game:notice', { message: t('El barco ha vuelto: la versión está publicada.') });
        });
        return undefined;
      },
      async close() {
        void ports.run(async ({ fact }) => fact('game:port', { state: 'closed' }));
        return undefined;
      },
      async enter() {
        return { url: new URL(`tutorial/demo.html?p=${last?.id ?? 'bakery'}&lang=${currentLang()}`, base).href };
      },
    },
    github: {
      demo: true,
      async open() {
        void ports.run(async ({ fact, wait }) => {
          fact('game:remote', { state: 'copying', sha: head });
          await wait(2500);
          fact('game:remote', { state: 'ok', sha: head });
        });
        return undefined;
      },
      async close() {
        void ports.run(async ({ fact }) => fact('game:remote', { state: 'closed' }));
        return undefined;
      },
    },
    built: () => last,
    start() {
      void work.run(async ({ fact }) => {
        fact('game:world_founded', { name: t('Tutorial'), at: Date.now() });
        fact('game:clock', { day: 1 });
        fact('game:agent_moved', { agentId: DRONE, role: 'builder', tile: CAMP, activity: t('En el campamento') });
      });
    },
  };
}
