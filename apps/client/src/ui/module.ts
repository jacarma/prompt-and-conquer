import type { Module, WorldState } from '@pac/protocol';
import { blueprint, keyOf, seedOf, variants } from '../scene/buildings.ts';
import { t } from '../i18n.ts';

const KIND_LABEL: Record<Module['kind'], string> = {
  web: 'WEB',
  auth: t('ACCESS'),
  api: 'API',
  data: t('DATA'),
  payments: t('PAYMENTS'),
  infra: t('INFRASTRUCTURE'),
};

/**
 * A building's card: what it is, what was agreed, what the agent says it did
 * and the changes behind it. Everything here comes from agents: textContent
 * only, and links only if they are http(s).
 */
export function createModuleCard(getState: () => WorldState, onImprove: (moduleId: string, name: string) => void) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('modCard'), kind = $('modKind'), name = $('modName'), status = $('modStatus');
  const plan = $('modPlan'), summary = $('modSummary'), changes = $<HTMLUListElement>('modChanges'), link = $<HTMLAnchorElement>('modLink');
  const steps = $<HTMLUListElement>('modSteps'), stepsH = $('modStepsH'), improve = $<HTMLButtonElement>('modImprove');
  const studio = $<HTMLAnchorElement>('modStudio');
  let current: string | null = null;

  function render() {
    const m = current ? getState().modules[current] : undefined;
    if (!m) return close();
    const r = m.report ?? {};
    kind.textContent = `${t('SITE')} · ${KIND_LABEL[m.kind]}`;
    name.textContent = m.name;
    const done = r.steps?.filter((st) => st.status === 'completed').length;
    status.textContent =
      m.status === 'done' ? t('Built.')
      : m.status === 'building' ? (r.steps?.length ? t('Under construction: {done} of {total} steps done.', { done: done ?? 0, total: r.steps.length }) : t('Under construction.')) + ' ' + t('It is finished when the agent says it is built and there is a new commit in the repo.')
      : t('Planned.');
    plan.textContent = r.plan ?? '';
    // The agent's own step list: ✓ done, ▶ the one it is on.
    steps.replaceChildren(...(r.steps ?? []).map((st) => {
      const li = document.createElement('li');
      li.className = st.status;
      li.textContent = st.step;
      return li;
    }));
    stepsH.hidden = !r.steps?.length;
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
    // This very building in the studio: same base, size, emblem, façade and variant.
    const d = r.design;
    studio.hidden = !d;
    if (d) {
      const key = keyOf(blueprint(d, seedOf(m.id)));
      const v = Math.max(0, variants(d).findIndex((b) => keyOf(b) === key));
      studio.href = `estudio?${new URLSearchParams({ base: d.base, size: String(d.size), emblem: d.emblem, facade: d.facade, v: String(v) })}`;
    }
    // Only finished buildings, and only while no unit is already working on it.
    const busy = Object.values(getState().agents).some((a) => a.tile.x === m.tile.x && a.tile.z === m.tile.z);
    improve.hidden = m.status !== 'done' || busy;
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
  improve.addEventListener('click', () => {
    const m = current ? getState().modules[current] : undefined;
    if (!m) return;
    close();
    onImprove(m.id, m.name);
  });

  return { open, close, sync: () => { if (current) render(); }, isOpen: () => current !== null };
}
