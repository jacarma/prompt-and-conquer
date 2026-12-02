import type { Decision, WorldState } from '@pac/protocol';

const KIND_LABEL: Record<Decision['kind'], string> = {
  build: 'CONSTRUCCIÓN',
  defense: 'DEFENSA',
  conquest: 'CONQUISTA',
};

/** The decision card: one question, a few options, one button. */
export function createDecisionCard(getState: () => WorldState, decide: (interruptId: string, choice: string | null) => void) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('card'), kind = $('cardKind'), q = $('cardQ'), risk = $('cardRisk'), opts = $('opts'), go = $<HTMLButtonElement>('go');
  let current: Decision | null = null;
  let picked: string | null = null;

  function render() {
    if (!current) return;
    const d = current;
    card.classList.toggle('defense', d.kind === 'defense');
    const where = d.moduleId ? getState().modules[d.moduleId]?.name : d.territoryId ? getState().territories[d.territoryId]?.name : undefined;
    kind.textContent = where ? `${KIND_LABEL[d.kind]} · ${where.toUpperCase()}` : KIND_LABEL[d.kind];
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
      if (o.id === d.recommended) { const r = document.createElement('span'); r.className = 'rec px'; r.textContent = 'RECOMENDADO'; b.appendChild(r); }
      b.addEventListener('click', () => { picked = o.id; render(); });
      return b;
    }));
  }

  function open(interruptId?: string | null) {
    const s = getState();
    const d = (interruptId ? s.decisions.find((x) => x.interruptId === interruptId) : undefined) ?? s.decisions[0];
    if (!d) { close(); return false; }
    current = d;
    picked = d.recommended ?? d.options[0]?.id ?? null;
    render();
    card.classList.add('on');
    return true;
  }

  function close() {
    current = null;
    card.classList.remove('on');
  }

  go.addEventListener('click', () => {
    if (!current || !picked) return;
    const id = current.interruptId;
    close();
    decide(id, picked);
  });

  /** Closes the card if its decision disappeared (answered elsewhere, expired…). */
  function sync(state: WorldState) {
    if (current && !state.decisions.some((d) => d.interruptId === current?.interruptId)) close();
  }

  return { open, close, sync, isOpen: () => current !== null };
}
