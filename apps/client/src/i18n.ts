import { t as tr } from '@pac/protocol';
import type { Lang, Params } from '@pac/protocol';

/**
 * The interface's language: what the bridge's settings say, remembered here
 * so the next load starts in it; the first time, the browser's (Spanish if it
 * prefers Spanish, English otherwise). Copy is written in English and looked
 * up in @pac/protocol's dictionary (i18n.ts).
 */
const KEY = 'pac.lang';
/** The browser's language, as one of the game's. */
export const systemLang = (langs: readonly string[] = navigator.languages ?? [navigator.language]): Lang =>
  /^es\b/i.test(langs[0] ?? '') ? 'es' : 'en';
let lang: Lang = (() => {
  try {
    const kept = localStorage.getItem(KEY);
    return kept === 'es' || kept === 'en' ? kept : systemLang();
  } catch { return systemLang(); }
})();

export const currentLang = (): Lang => lang;

/** Sets the language; true if it changed. */
export function setLang(l: Lang): boolean {
  if (l === lang) return false;
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  return true;
}

/** `en` in the player's language. */
export const t = (en: string, p?: Params): string => tr(lang, en, p);

/** Translates the page's own copy (text, placeholders, labels) in place. Agent text is set later, with textContent. */
export function translatePage(root: HTMLElement = document.body): void {
  document.documentElement.lang = lang;
  // Copy with markup comes written in both languages: show the player's.
  for (const el of root.querySelectorAll<HTMLElement>('[data-lang]')) el.hidden = el.dataset['lang'] !== lang;
  if (lang === 'en') return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = n.nodeValue ?? '';
    const key = s.trim();
    if (key) {
      const es = t(key);
      if (es !== key) n.nodeValue = s.replace(key, es);
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('[placeholder], [aria-label], [title]')) {
    for (const a of ['placeholder', 'aria-label', 'title']) {
      const v = el.getAttribute(a);
      if (v) el.setAttribute(a, t(v));
    }
  }
}
