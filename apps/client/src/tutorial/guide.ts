import type { WorldState } from '@pac/protocol';
import { t } from '../i18n.ts';
import { presets } from './backend.ts';

/**
 * The tutorial's guide: one step at a time, a hint, the thing to tap
 * highlighted, and the step done when the world (or the screen) shows it.
 * The same steps play themselves with `auto` (for the video): a finger moves
 * to each target and taps it.
 */

export const REPO_URL = 'https://github.com/jacarma/prompt-and-conquer';
export const FEEDBACK_URL = `${REPO_URL}/discussions/1`;

interface Step {
  say: string;
  /** What to tap now (it may not exist yet, or change as the player moves). */
  target?: () => Element | null | undefined;
  /** Done: the next step comes. Without it, the step waits for the bubble's button. */
  done?: (s: WorldState) => boolean;
  /** The bubble's button. */
  next?: string;
  /** In auto mode, how long to let it be read before acting (ms). */
  read?: number;
  /** In auto mode, what to do (default: tap the target, or the bubble's button). */
  act?: () => Promise<void>;
}

const $ = (id: string) => document.getElementById(id);
const on = (id: string) => !!$(id)?.classList.contains('on');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function startGuide(getState: () => WorldState, subscribe: (l: () => void) => void, opts: { auto: boolean; landed: () => boolean }): void {
  const bubble = document.createElement('div');
  bubble.id = 'tutor';
  bubble.setAttribute('role', 'status');
  const text = document.createElement('p');
  const row = document.createElement('div');
  row.className = 'row';
  const skip = document.createElement('button');
  skip.type = 'button';
  skip.className = 'icon';
  skip.textContent = '✕';
  skip.setAttribute('aria-label', t('Saltar el tutorial'));
  const nextB = document.createElement('button');
  nextB.type = 'button';
  nextB.className = 'go';
  bubble.append(skip, text, row);

  const finger = document.createElement('div');
  finger.id = 'finger';
  if (opts.auto) document.body.append(finger);

  // Ready-made orders in the order sheet: a tap writes one in.
  const sheet = $('orderSheet')!, box = $('orderText') as HTMLTextAreaElement;
  const chips = document.createElement('div');
  chips.className = 'chips';
  for (const p of presets()) {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'chip';
    c.textContent = p.text;
    c.addEventListener('click', () => { box.value = p.text; });
    chips.append(c);
  }
  sheet.insertBefore(chips, box);

  const portButton = (i: number) => (on('portCard') ? document.querySelectorAll('#portList .pcard')[i]?.querySelector('.go') : $('bExplore'));
  const module = (s: WorldState) => Object.values(s.modules)[0];

  const steps: Step[] = [
    { say: t('Esto es una demo: aquí nada se construye de verdad. En el juego real, la IA crea software real, y tú la diriges así. Cada proyecto empieza como tierra virgen; tu nave acaba de aterrizar.'), next: t('Empezar'), read: 9000 },
    { say: t('Toca «Construir» para encargarle algo al agente.'), target: () => $('bBuild'), done: (s) => on('orderSheet') || !!module(s) },
    {
      say: t('Elige un encargo (o escribe el tuyo) y toca «Encargar».'),
      target: () => (box.value.trim() ? $('orderGo') : chips.firstElementChild),
      done: (s) => !!module(s),
      act: async () => { await tap(chips.firstElementChild); await tap($('orderGo')); },
    },
    {
      say: t('Antes de construir, el agente pregunta lo que necesita. Toca la «?» sobre la obra.'),
      target: () => document.querySelector('.mark.ask'),
      done: (s) => on('card') || (!!module(s)?.report?.plan && s.decisions.length === 0),
    },
    { say: t('Elige una respuesta (la recomendada ya está marcada) y toca «Decidir».'), target: () => $('go'), done: (s) => s.decisions.length === 0 },
    { say: t('El dron construye. El progreso es su propia lista de pasos: nada de porcentajes inventados.'), done: (s) => module(s)?.status === 'done' },
    {
      say: t('¡Terminado! Toca su nombre para ver qué se hizo.'),
      target: () => document.querySelector('.tag[data-module]:not(.wip):not(.hid)'),
      done: () => on('modCard'),
      read: 2500,
    },
    {
      say: t('Ahora, a verlo funcionando: cierra la tarjeta y toca «Explorar».'),
      target: () => (on('modCard') ? $('modClose') : $('bExplore')),
      done: () => on('portCard'),
      read: 3500,
      act: async () => { if (on('modCard')) await tap($('modClose')); await tap($('bExplore')); },
    },
    { say: t('Esto es el puerto. Ábrelo: cada versión nueva del proyecto se publicará aquí.'), target: () => portButton(0), done: (s) => !!s.port },
    { say: t('El barco zarpa con la versión nueva y vuelve cuando está publicada.'), done: (s) => s.port?.state === 'ready' },
    {
      say: t('Lista. Toca «Explorar» y luego «Visitar».'),
      target: () => portButton(0),
      done: () => on('frameCard'),
      act: async () => { if (!on('portCard')) await tap($('bExplore')); await tap(portButton(0)); },
    },
    { say: t('Esto es lo que ha hecho el agente. En el juego de verdad se sirve desde tu ordenador. Ciérralo cuando quieras.'), target: () => $('frameX'), done: () => !on('frameCard'), read: 5000 },
    {
      say: t('Por último, el puerto de GitHub: copia cada versión en un repo tuyo. Aquí es de prueba y no pide nada.'),
      target: () => portButton(1),
      done: (s) => s.remote?.state === 'ok',
      read: 3500,
      act: async () => { if (!on('portCard')) await tap($('bExplore')); await tap(portButton(1)); },
    },
    { say: t('¡Tutorial completado! Para jugar con agentes de verdad, instálalo en tu ordenador: es gratis y de código abierto. Y cuéntame qué te ha parecido: es un prototipo y tu opinión me ayuda mucho.'), next: t('Seguir jugando'), read: 6000 },
  ];

  let i = -1;
  let lit: Element | null | undefined;
  let acting = false;

  function light(e: Element | null | undefined) {
    if (e === lit) return;
    lit?.classList.remove('tut-on');
    e?.classList.add('tut-on');
    lit = e;
  }

  function show() {
    const step = steps[i];
    if (!step) return end();
    text.textContent = `${i + 1}/${steps.length} · ${step.say}`;
    const buttons: HTMLElement[] = [];
    if (step.next) {
      nextB.textContent = step.next;
      buttons.push(nextB);
    }
    if (i === steps.length - 1) {
      const link = (href: string, label: string) => {
        const a = document.createElement('a');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'go';
        a.textContent = label;
        return a;
      };
      buttons.unshift(link(FEEDBACK_URL, t('Dar tu opinión')), link(REPO_URL, t('Instalarlo (GitHub)')));
    }
    row.replaceChildren(...buttons);
    row.hidden = !buttons.length;
    check();
    if (opts.auto) void play(i);
  }

  function advance() {
    i++;
    show();
  }

  function check() {
    const step = steps[i];
    if (!step) return;
    if (step.done?.(getState())) return advance();
    light(step.target?.());
  }

  function end() {
    light(undefined);
    bubble.remove();
    finger.remove();
    clearInterval(timer);
  }

  /** Auto mode: the finger goes to `e` and taps it. */
  async function tap(e: Element | null | undefined) {
    if (!e) return;
    const r = e.getBoundingClientRect();
    finger.style.transform = `translate(${r.left + r.width / 2}px, ${r.top + r.height / 2}px)`;
    await sleep(800);
    finger.classList.add('down');
    await sleep(180);
    (e as HTMLElement).click();
    finger.classList.remove('down');
    await sleep(500);
  }

  async function play(at: number) {
    const step = steps[at]!;
    await sleep(step.read ?? 1600);
    // Wait for what it needs to tap (a question takes a moment to come).
    for (let k = 0; k < 60 && at === i && step.target && !step.target(); k++) await sleep(250);
    if (at !== i || acting) return;
    acting = true;
    try {
      if (step.act) await step.act();
      else if (step.target) await tap(step.target());
      else if (step.next) await tap(nextB);
    } finally {
      acting = false;
    }
  }

  nextB.addEventListener('click', () => {
    if (i === steps.length - 1) return end();
    advance();
  });
  skip.addEventListener('click', end);
  // The world tells most steps; the screen (a card opened or closed) the rest.
  subscribe(check);
  let timer = 0;
  // The first step once the ship is down: the landing shows the land, and the bubble would hide the ship.
  const begin = () => {
    if (!opts.landed()) return void setTimeout(begin, 250);
    document.body.append(bubble);
    timer = window.setInterval(check, 400);
    advance();
  };
  begin();
}
