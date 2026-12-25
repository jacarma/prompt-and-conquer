/**
 * How to run a project, from its files. Pure: the supervisor gives it a way
 * to look at the checkout.
 *
 * In order: the manifest, `.pac/world.json` (what the agent says; the older
 * `.pac/preview.json` too), then `package.json` (`start` → a server; `build`
 * → the files it leaves in dist/, build/ or out/), then an `index.html` at
 * the root (static files as they are).
 *
 * The arch's pieces (the local CI, run before a version is shown): the
 * manifest's `check` (one command or a list) and `test`. Without either key,
 * the `lint`, `typecheck` and `test` scripts of `package.json`.
 */

/** One of the arch's pieces: what the player sees, and the command. */
export interface Piece { name: string; run: string }

export type Plan =
  | { kind: 'static'; install?: string; build?: string; /** Candidates, first that exists after the build. */ roots: string[]; checks?: Piece[] }
  | { kind: 'server'; install?: string; build?: string; start: string; checks?: Piece[] }
  | { kind: 'none'; reason: string };

export interface Files {
  has(path: string): boolean;
  read(path: string): string | undefined;
}

export const MANIFESTS = ['.pac/world.json', '.pac/preview.json'] as const;

const json = (s: string | undefined): Record<string, unknown> | undefined => {
  if (s === undefined) return undefined;
  try {
    const v: unknown = JSON.parse(s);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** A path inside the checkout: relative, no way out. */
const inside = (p: string) => !p.startsWith('/') && !p.split(/[\\/]/).includes('..');

/** What `npm init` leaves as the test script: not a test. */
const NO_TEST = /no test specified/;

/** A piece's name from its command: the tool, without the runner (`npx biome check .` → biome). */
export function pieceName(cmd: string): string {
  const words = cmd.trim().split(/\s+/);
  while (words.length > 1 && /^(npx|pnpm|yarn|bunx|exec|run|npm|python3?|-m|uv|poetry)$/.test(words[0]!)) words.shift();
  return (words[0] ?? cmd).replace(/^.*\//, '').slice(0, 24);
}

/** The manifest's pieces, or undefined if it says nothing about them (then package.json's count). */
function manifestPieces(c: Record<string, unknown>): Piece[] | undefined {
  if (!('check' in c) && !('test' in c)) return undefined;
  const checks = Array.isArray(c['check']) ? c['check'] : [c['check']];
  const out: Piece[] = [];
  for (const v of checks) {
    const run = str(v);
    if (run) out.push({ name: pieceName(run), run });
  }
  const test = str(c['test']);
  if (test) out.push({ name: 'tests', run: test });
  return out;
}

function scriptPieces(scripts: Record<string, unknown>): Piece[] {
  const out: Piece[] = [];
  if (str(scripts['lint'])) out.push({ name: 'lint', run: 'npm run lint' });
  if (str(scripts['typecheck'])) out.push({ name: 'types', run: 'npm run typecheck' });
  const t = str(scripts['test']);
  if (t && !NO_TEST.test(t)) out.push({ name: 'tests', run: 'npm test' });
  return out;
}

const withChecks = <P extends Plan>(p: P, checks: Piece[] | undefined): P =>
  checks?.length && p.kind !== 'none' ? { ...p, checks } : p;

export function detect(f: Files): Plan {
  const pkg = f.has('package.json') ? json(f.read('package.json')) : undefined;
  const scripts = (typeof pkg?.['scripts'] === 'object' && pkg['scripts'] !== null ? pkg['scripts'] : {}) as Record<string, unknown>;
  const manifest = MANIFESTS.find((m) => f.has(m));
  if (manifest) {
    const c = json(f.read(manifest));
    if (!c) return { kind: 'none', reason: `${manifest} is not a valid JSON object` };
    const install = str(c['install']);
    const build = str(c['build']);
    const start = str(c['start']);
    const root = str(c['static']);
    const checks = manifestPieces(c) ?? scriptPieces(scripts);
    if (start) return withChecks({ kind: 'server', start, ...(install ? { install } : {}), ...(build ? { build } : {}) }, checks);
    if (root && inside(root)) return withChecks({ kind: 'static', roots: [root], ...(install ? { install } : {}), ...(build ? { build } : {}) }, checks);
    return { kind: 'none', reason: `${manifest} needs «start» (a server) or «static» (a folder)` };
  }
  if (f.has('package.json')) {
    if (!pkg) return { kind: 'none', reason: 'package.json is not a valid JSON object' };
    const hasDeps = ['dependencies', 'devDependencies'].some((k) => typeof pkg[k] === 'object' && pkg[k] !== null && Object.keys(pkg[k] as object).length > 0);
    const install = hasDeps ? (f.has('package-lock.json') ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund') : undefined;
    const build = str(scripts['build']) ? 'npm run build' : undefined;
    const checks = scriptPieces(scripts);
    if (str(scripts['start'])) return withChecks({ kind: 'server', start: 'npm run start', ...(install ? { install } : {}), ...(build ? { build } : {}) }, checks);
    if (build) return withChecks({ kind: 'static', roots: ['dist', 'build', 'out'], ...(install ? { install } : {}), build }, checks);
    if (f.has('index.html')) return withChecks({ kind: 'static', roots: ['.'], ...(install ? { install } : {}) }, checks);
    return { kind: 'none', reason: 'package.json without «start» or «build», and no index.html' };
  }
  if (f.has('index.html')) return { kind: 'static', roots: ['.'] };
  return { kind: 'none', reason: 'No index.html, package.json or .pac/world.json at the root' };
}
