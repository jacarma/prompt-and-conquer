import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { t, translated } from '@pac/protocol';

const root = join(import.meta.dirname, '..');

/** Copy that would stay in English in Spanish: every t('…') in the code, and the page's own text. */
test('every piece of the game\'s copy has a Spanish version', () => {
  const missing = new Set<string>();
  const src = join(root, 'src');
  const files = [...readdirSync(src).filter((f) => f.endsWith('.ts')).map((f) => join(src, f)), ...['ui', 'tutorial'].flatMap((d) => readdirSync(join(src, d)).map((f) => join(src, d, f)))];
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) {
      const key = m[1]!.replace(/\\'/g, "'");
      if (!translated(key)) missing.add(key);
    }
  }
  // The game's page, all of it but the studio (a tool for us, in Spanish).
  const page = readFileSync(join(root, 'index.html'), 'utf8');
  const html = page.replace(/<main class="studio"[\s\S]*?<\/main>/, '');
  // Blocks written in each language (they have markup inside) don't go through the dictionary.
  const body = html.slice(html.indexOf('<body')).replace(/<(\w+)[^>]*data-lang="(?:es|en)"[^>]*>[\s\S]*?<\/\1>/g, '');
  for (const m of body.matchAll(/>([^<>]*[A-Za-z]{2}[^<>]*)</g)) {
    const text = m[1]!.trim();
    if (text && !/^[\d\s·/–-]+$/.test(text) && !translated(text)) missing.add(text);
  }
  for (const m of body.matchAll(/(?:placeholder|aria-label|title)="([^"]+)"/g)) if (!translated(m[1]!)) missing.add(m[1]!);
  assert.deepEqual([...missing], []);
});

test('values fill in, in either language', () => {
  assert.equal(t('es', 'Travelling to «{name}»…', { name: 'Shop' }), 'Viajando a «Shop»…');
  assert.equal(t('en', 'Travelling to «{name}»…', { name: 'Shop' }), 'Travelling to «Shop»…');
  assert.equal(t('es', 'something untranslated'), 'something untranslated');
});
