import type { Backend, Rules, RulesInfo } from '../backend.ts';
import { t } from '../i18n.ts';

/**
 * The world's rules (the ship's card): the project's AGENTS.md, the player's.
 * Sencillo: a few choices, written by the bridge as a block of the file.
 * Texto: the whole file. The file may hold anything (a repo brought from
 * elsewhere): it only ever goes into a textarea's value.
 */
export function createRulesCard(rules: NonNullable<Backend['rules']>, toast: (msg: string) => void) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('rulesCard');
  const simpleTab = $<HTMLButtonElement>('rulesSimpleTab'), textTab = $<HTMLButtonElement>('rulesTextTab');
  const simple = $('rulesSimple'), text = $<HTMLTextAreaElement>('rulesText');
  const arch = $<HTMLSelectElement>('rulesArch'), tests = $<HTMLSelectElement>('rulesTests'), libs = $<HTMLInputElement>('rulesLibs');
  const go = $<HTMLButtonElement>('rulesGo');
  const boxes = (id: string) => [...$(id).querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  let mode: 'simple' | 'text' = 'simple';

  function show(m: 'simple' | 'text') {
    mode = m;
    simpleTab.setAttribute('aria-pressed', String(m === 'simple'));
    textTab.setAttribute('aria-pressed', String(m === 'text'));
    simple.hidden = m !== 'simple';
    text.hidden = m !== 'text';
  }
  simpleTab.addEventListener('click', () => show('simple'));
  textTab.addEventListener('click', () => show('text'));

  function render(i: RulesInfo) {
    arch.value = i.rules.arch;
    tests.value = i.rules.tests;
    libs.value = i.rules.libs;
    for (const b of boxes('rulesLangs')) b.checked = i.rules.langs.includes(b.value);
    for (const b of boxes('rulesStyles')) b.checked = i.rules.styles.includes(b.value);
    text.value = i.text;
    $('rulesMine').textContent = i.form
      ? t('Lo que escribas en «Texto» fuera de estas opciones se respeta.')
      : t('Este proyecto ya tenía sus normas: al guardar aquí, estas opciones se añaden al final, sin tocar lo demás.');
    // A file written by hand opens as it is.
    show(i.form ? 'simple' : 'text');
  }

  const chosen = (): Rules => ({
    arch: arch.value as Rules['arch'],
    langs: boxes('rulesLangs').filter((b) => b.checked).map((b) => b.value),
    styles: boxes('rulesStyles').filter((b) => b.checked).map((b) => b.value),
    tests: tests.value as Rules['tests'],
    libs: libs.value.trim(),
  });

  go.addEventListener('click', async () => {
    go.disabled = true;
    const error = await rules.save(mode === 'text' ? { text: text.value } : { rules: chosen() });
    go.disabled = false;
    if (error) return toast(error);
    card.classList.remove('on');
  });
  $('rulesClose').addEventListener('click', () => card.classList.remove('on'));

  return {
    async open() {
      card.classList.add('on', 'busy');
      const i = await rules.get();
      card.classList.remove('busy');
      if ('error' in i) { card.classList.remove('on'); return toast(i.error); }
      render(i);
    },
    close: () => card.classList.remove('on'),
  };
}
