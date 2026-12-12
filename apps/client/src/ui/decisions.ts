import type { Decision, WorldState } from '@pac/protocol';
import { t } from '../i18n.ts';

/** Translated when shown, not on import: the language may be set after this module loads. */
const KIND_LABEL: Record<Decision['kind'], () => string> = {
  build: () => t('CONSTRUCCIÓN'),
  defense: () => t('DEFENSA'),
  conquest: () => t('CONQUISTA'),
};

/** The decision card: one question, a few options, one button. */
export function createDecisionCard(getState: () => WorldState, decide: (interruptId: string, choice: string | null, text?: string) => void) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('card'), kind = $('cardKind'), q = $('cardQ'), risk = $('cardRisk'), opts = $('opts'), go = $<HTMLButtonElement>('go');
  const text = $<HTMLTextAreaElement>('cardText');
  let current: Decision | null = null;
  let picked: string | null = null;

  function render() {
    if (!current) return;
    const d = current;
    card.classList.toggle('defense', d.kind === 'defense');
    const where = d.moduleId ? getState().modules[d.moduleId]?.name : d.territoryId ? getState().territories[d.territoryId]?.name : undefined;
    kind.textContent = where ? `${KIND_LABEL[d.kind]()} · ${where.toUpperCase()}` : KIND_LABEL[d.kind]();
    q.textContent = d.question;
    risk.textContent = d.risk ?? '';
    opts.replaceChildren(...d.options.map((o) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'opt';
      b.setAttribute('aria-pressed', String(o.id === picked));
      const label = document.createElement('span');
      label.textContent = o.label;
      if (o.detail) { const s = document.createElement('small'); s.textContent = o.detail; label.appendChild(s); }
      b.appendChild(label);
      if (o.id === d.recommended) { const r = document.createElement('span'); r.className = 'rec px'; r.textContent = t('RECOMENDADO'); b.appendChild(r); }
      b.addEventListener('click', () => {
        picked = o.id;
        render();
        if (o.input !== undefined) text.focus();
      });
      return b;
    }));
    // Some options ask for words: «Cambiar algo», «Contestar».
    const input = d.options.find((o) => o.id === picked)?.input;
    text.hidden = input === undefined;
    text.placeholder = input ?? '';
  }

  function open(interruptId?: string | null, opts: { animate?: boolean } = {}) {
    const s = getState();
    const d = (interruptId ? s.decisions.find((x) => x.interruptId === interruptId) : undefined) ?? s.decisions[0];
    if (!d) { close(); return false; }
    if (current?.interruptId !== d.interruptId) text.value = '';
    current = d;
    picked = d.recommended ?? d.options[0]?.id ?? null;
    render();
    card.classList.add('on');
    // A different question slides in, so it doesn't look like the same one.
    if (opts.animate) {
      card.classList.remove('next');
      void card.offsetWidth;
      card.classList.add('next');
    }
    return true;
  }

  function close() {
    current = null;
    card.classList.remove('on');
  }

  go.addEventListener('click', () => {
    if (!current || !picked) return;
    const asks = current.options.find((o) => o.id === picked)?.input !== undefined;
    const words = text.value.trim();
    if (asks && !words) return void text.focus();
    const id = current.interruptId;
    close();
    if (asks) decide(id, picked, words);
    else decide(id, picked);
    text.value = '';
    answeredAt = Date.now();
    // Straight on to the next question, if there is one.
    if (getState().decisions.length > 0) open(null, { animate: true });
  });

  let answeredAt = 0;
  /** Questions that arrive soon after an answer (the agent's next round) open by themselves. */
  function arrived(blocked: boolean) {
    if (current || blocked || Date.now() - answeredAt > 60_000) return;
    open(null, { animate: true });
  }

  /** Closes the card if its decision disappeared (answered elsewhere, expired…). */
  function sync(state: WorldState) {
    if (current && !state.decisions.some((d) => d.interruptId === current?.interruptId)) close();
  }

  return { open, close, sync, arrived, isOpen: () => current !== null };
}
