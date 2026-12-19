import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Lang } from './settings.ts';

/**
 * The project's rules: the player's, in `AGENTS.md` at the root of the
 * world's repo (OpenCode reads it on its own, and so does any other tool).
 * The game's own rules (questions, git, parts) live apart, outside the
 * project. The ⚙ of the ship writes this file in one of two ways:
 *
 * - simple: a few choices, written as a block between markers that also
 *   keep the choices themselves (`<!-- pac:normas {…} -->`), so the form can
 *   read them back. Anything outside the block is never touched.
 * - text: the whole file, as the player writes it.
 *
 * Every save is a commit signed `jugador` on main, like anyone's work.
 */

export const RULES_FILE = 'AGENTS.md';

export const ARCHS = ['modulos', 'capas', 'libre'] as const;
export const LANGS = ['typescript', 'javascript', 'python'] as const;
export const STYLES = ['eslint', 'prettier', 'biome', 'ruff'] as const;
export const TESTS = ['si', 'no', 'libre'] as const;
export type Arch = (typeof ARCHS)[number];

export interface Rules {
  arch: Arch;
  langs: (typeof LANGS)[number][];
  styles: (typeof STYLES)[number][];
  tests: (typeof TESTS)[number];
  /** Free words: libraries to use or to avoid. One line. */
  libs: string;
}

export const DEFAULT_RULES: Rules = { arch: 'modulos', langs: [], styles: [], tests: 'libre', libs: '' };
export const MAX_LIBS = 300;
export const MAX_TEXT = 32 * 1024;

const oneOf = <T extends string>(all: readonly T[], v: unknown): v is T => typeof v === 'string' && (all as readonly string[]).includes(v);
const some = <T extends string>(all: readonly T[], v: unknown): T[] => (Array.isArray(v) ? all.filter((x) => v.includes(x)) : []);

/** The choices from anything (a request, the file): unknown values fall back to the defaults. */
export function readRules(v: unknown): Rules {
  const r = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  return {
    arch: oneOf(ARCHS, r['arch']) ? r['arch'] : DEFAULT_RULES.arch,
    langs: some(LANGS, r['langs']),
    styles: some(STYLES, r['styles']),
    tests: oneOf(TESTS, r['tests']) ? r['tests'] : DEFAULT_RULES.tests,
    // One line, nothing that could end the comment that keeps it.
    libs: typeof r['libs'] === 'string' ? r['libs'].replace(/[\r\n<>`]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LIBS) : '',
  };
}

const BLOCK = /<!-- pac:normas (\{.*?\}) -->[\s\S]*?<!-- \/pac:normas -->\n?/;

/** The choices kept in the file's block, if it has one. */
export function parseRules(text: string): Rules | undefined {
  const m = BLOCK.exec(text);
  if (!m) return undefined;
  try {
    return readRules(JSON.parse(m[1]!));
  } catch {
    return undefined;
  }
}

const NAMES: Record<string, string> = { typescript: 'TypeScript', javascript: 'JavaScript', python: 'Python', eslint: 'ESLint', prettier: 'Prettier', biome: 'Biome', ruff: 'Ruff' };
const list = (xs: string[], and: string) => {
  const n = xs.map((x) => NAMES[x] ?? x);
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} ${and} ${n.at(-1)}`;
};

const COPY = {
  es: {
    head: '## Normas elegidas en el juego',
    modulos: '- Arquitectura: un módulo por funcionalidad, en su propia carpeta, con su código, sus estilos y sus tests. Lo compartido, aparte y pequeño. El escaparate (la entrada: `index.html`, el arranque, los estilos globales) solo junta los módulos.',
    capas: '- Arquitectura: por capas (interfaz, lógica, datos), cada una en su carpeta.',
    refactor: '- El código que ya existe se reorganiza solo cuando la tarea ya lo toca y sale barato; nunca como objetivo en sí.',
    langs: '- Lenguaje: {x}.',
    styles: '- Estilo: {x}; deja el código sin avisos.',
    si: '- Tests: cada cambio con sus tests, y que pasen antes de subir.',
    no: '- Tests: no hacen falta.',
    libs: '- Librerías: {x}',
    and: 'y',
    file: '# Normas del proyecto',
    yours: '<!-- Debajo, tus propias normas: los agentes las siguen en todo el proyecto. -->',
  },
  en: {
    head: '## Rules chosen in the game',
    modulos: '- Architecture: one module per feature, in its own folder, with its code, styles and tests. Shared code apart and small. The storefront (the entry point: `index.html`, startup, global styles) only puts the modules together.',
    capas: '- Architecture: by layers (interface, logic, data), each in its folder.',
    refactor: '- Existing code is reorganised only when the task already touches it and it comes cheap; never as a goal in itself.',
    langs: '- Language: {x}.',
    styles: '- Style: {x}; leave the code without warnings.',
    si: '- Tests: every change with its tests, passing before pushing.',
    no: '- Tests: not needed.',
    libs: '- Libraries: {x}',
    and: 'and',
    file: '# Project rules',
    yours: '<!-- Below, your own rules: the agents follow them across the project. -->',
  },
} as const;

/** The block for these choices, markers included. */
export function renderBlock(r: Rules, lang: Lang = 'en'): string {
  const c = COPY[lang];
  const lines: string[] = [c.head];
  if (r.arch !== 'libre') lines.push(c[r.arch]);
  lines.push(c.refactor);
  if (r.langs.length) lines.push(c.langs.replace('{x}', list(r.langs, c.and)));
  if (r.styles.length) lines.push(c.styles.replace('{x}', list(r.styles, c.and)));
  if (r.tests !== 'libre') lines.push(c[r.tests]);
  if (r.libs) lines.push(c.libs.replace('{x}', r.libs));
  return `<!-- pac:normas ${JSON.stringify(r)} -->\n${lines.join('\n')}\n<!-- /pac:normas -->\n`;
}

/** `text` with the block for `r`: in place of the old one, or added (a whole new file if there was none). */
export function withRules(text: string, r: Rules, lang: Lang = 'en'): string {
  const block = renderBlock(r, lang);
  if (BLOCK.test(text)) return text.replace(BLOCK, () => block);
  if (!text.trim()) return `${COPY[lang].file}\n\n${block}\n${COPY[lang].yours}\n`;
  return `${text.replace(/\s*$/, '')}\n\n${block}`;
}

// --- The file in the world's repo (bare) -------------------------------------

function git(gitDir: string, args: string[], opts: { input?: string; env?: Record<string, string> } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['-c', 'safe.directory=*', `--git-dir=${gitDir}`, ...args], { env: { ...process.env, ...opts.env }, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    // git may exit before reading (an error, or no input wanted): a broken pipe is not ours to throw.
    child.stdin?.on('error', () => {});
    child.stdin?.end(opts.input ?? '');
  });
}

const head = (gitDir: string) => git(gitDir, ['rev-parse', '--verify', '--quiet', 'refs/heads/main']).then((s) => s.trim() || undefined, () => undefined);

/** The world's repo, made if the agent's container hasn't yet (same user, same layout). */
export async function ensureRepo(gitDir: string): Promise<void> {
  const ok = await git(gitDir, ['rev-parse', '--git-dir']).then(() => true, () => false);
  if (!ok) await new Promise<void>((res, rej) => execFile('git', ['init', '-q', '--bare', '-b', 'main', gitDir], (e) => (e ? rej(e) : res())));
}

/** The file on main, or undefined (no main yet, or no file). */
export async function readRulesFile(gitDir: string): Promise<{ text: string; main: boolean } | { text: undefined; main: boolean }> {
  const h = await head(gitDir);
  if (!h) return { text: undefined, main: false };
  const text = await git(gitDir, ['show', `${h}:${RULES_FILE}`]).catch(() => undefined);
  return { text, main: true };
}

const WHO = { GIT_AUTHOR_NAME: 'jugador', GIT_AUTHOR_EMAIL: 'jugador@pac.local', GIT_COMMITTER_NAME: 'jugador', GIT_COMMITTER_EMAIL: 'jugador@pac.local' };

/**
 * Commits `text` as the rules file on main, without a working copy: a blob,
 * a tree from main's, a commit, and main moved only if nobody pushed in
 * between (else, again on top). Returns the new commit, or undefined if the
 * file was already so.
 */
export async function commitRules(gitDir: string, text: string, message: string): Promise<string | undefined> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const parent = await head(gitDir);
    const blob = (await git(gitDir, ['hash-object', '-w', '--stdin'], { input: text })).trim();
    const tmp = mkdtempSync(join(tmpdir(), 'pac-rules-'));
    try {
      const env = { GIT_INDEX_FILE: join(tmp, 'index') };
      if (parent) await git(gitDir, ['read-tree', parent], { env });
      await git(gitDir, ['update-index', '--add', '--cacheinfo', `100644,${blob},${RULES_FILE}`], { env });
      const tree = (await git(gitDir, ['write-tree'], { env })).trim();
      if (parent && tree === (await git(gitDir, ['rev-parse', `${parent}^{tree}`])).trim()) return undefined;
      const commit = (await git(gitDir, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message], { env: WHO })).trim();
      // Only if main is still where it was (an agent may have just pushed).
      const moved = await git(gitDir, ['update-ref', 'refs/heads/main', commit, parent ?? '0'.repeat(40)]).then(() => true, () => false);
      if (moved) return commit;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  throw new Error('main no para de moverse');
}
