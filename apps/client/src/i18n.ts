import { t as tr } from '@pac/protocol';
import type { Lang, Params } from '@pac/protocol';

/**
 * The interface's language: what the bridge's settings say, remembered here
 * so the next load starts in it. Copy is written in Spanish and looked up in
 * @pac/protocol's dictionary (i18n.ts).
 */
const KEY = 'pac.lang';
let lang: Lang = (() => { try { return localStorage.getItem(KEY) === 'en' ? 'en' : 'es'; } catch { return 'es'; } })();

export const currentLang = (): Lang => lang;

/** Sets the language; true if it changed. */
export function setLang(l: Lang): boolean {
  if (l === lang) return false;
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  return true;
}

/** `es` in the player's language. */
export const t = (es: string, p?: Params): string => tr(lang, es, p);

/** Translates the page's own copy (text, placeholders, labels) in place. Agent text is set later, with textContent. */
export function translatePage(root: HTMLElement = document.body): void {
  document.documentElement.lang = lang;
  // Copy with markup comes written in both languages: show the player's.
  for (const el of root.querySelectorAll<HTMLElement>('[data-lang]')) el.hidden = el.dataset['lang'] !== lang;
  if (lang === 'es') return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = n.nodeValue ?? '';
    const key = s.trim();
    if (key) {
      const en = t(key);
      if (en !== key) n.nodeValue = s.replace(key, en);
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('[placeholder], [aria-label], [title]')) {
    for (const a of ['placeholder', 'aria-label', 'title']) {
      const v = el.getAttribute(a);
      if (v) el.setAttribute(a, t(v));
    }
  }
}
