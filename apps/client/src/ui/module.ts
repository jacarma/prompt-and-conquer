import type { Module, WorldState } from '@pac/protocol';

const KIND_LABEL: Record<Module['kind'], string> = {
  web: 'WEB',
  auth: 'ACCESO',
  api: 'API',
  data: 'DATOS',
  payments: 'PAGOS',
  infra: 'INFRAESTRUCTURA',
};

/**
 * A building's card: what it is, what was agreed, what the agent says it did
 * and the changes behind it. Everything here comes from agents: textContent
 * only, and links only if they are http(s).
 */
export function createModuleCard(getState: () => WorldState) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('modCard'), kind = $('modKind'), name = $('modName'), status = $('modStatus');
  const plan = $('modPlan'), summary = $('modSummary'), changes = $<HTMLUListElement>('modChanges'), link = $<HTMLAnchorElement>('modLink');
  let current: string | null = null;

  function render() {
    const m = current ? getState().modules[current] : undefined;
    if (!m) return close();
    const r = m.report ?? {};
    const agent = Object.values(getState().agents).find((a) => a.tile.x === m.tile.x && a.tile.z === m.tile.z);
    kind.textContent = `OBRA · ${KIND_LABEL[m.kind]}`;
    name.textContent = m.name;
    status.textContent =
      m.status === 'done' ? 'Construido.'
      : m.status === 'building' ? `En obra${agent?.activity ? `: ${agent.activity.toLowerCase()}` : ''}. Se termina cuando el agente lo da por construido y hay un commit nuevo en el repo.`
      : 'Planificado.';
    plan.textContent = r.plan ?? '';
    summary.textContent = r.summary ?? '';
    changes.replaceChildren(...(r.changes ?? []).map((c) => {
      const li = document.createElement('li');
      const id = document.createElement('code');
      id.textContent = c.id;
      li.append(id, document.createTextNode(c.message));
      return li;
    }));
    const url = r.url && /^https?:\/\//.test(r.url) ? r.url : '';
    link.hidden = !url;
    link.href = url || '#';
  }

  function open(moduleId: string) {
    current = moduleId;
    card.classList.add('on');
    render();
  }

  function close() {
    current = null;
    card.classList.remove('on');
  }

  $('modClose').addEventListener('click', close);

  return { open, close, sync: () => { if (current) render(); }, isOpen: () => current !== null };
}
