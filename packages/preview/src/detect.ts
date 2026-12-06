/**
 * How to run a project, from its files. Pure: the supervisor gives it a way
 * to look at the checkout.
 *
 * In order: `.pac/preview.json` (what the agent says), then `package.json`
 * (`start` → a server; `build` → the files it leaves in dist/, build/ or
 * out/), then an `index.html` at the root (static files as they are).
 */

export type Plan =
  | { kind: 'static'; install?: string; build?: string; /** Candidates, first that exists after the build. */ roots: string[] }
  | { kind: 'server'; install?: string; build?: string; start: string }
  | { kind: 'none'; reason: string };

export interface Files {
  has(path: string): boolean;
  read(path: string): string | undefined;
}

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

export function detect(f: Files): Plan {
  if (f.has('.pac/preview.json')) {
    const c = json(f.read('.pac/preview.json'));
    if (!c) return { kind: 'none', reason: '.pac/preview.json no es un objeto JSON válido' };
    const install = str(c['install']);
    const build = str(c['build']);
    const start = str(c['start']);
    const root = str(c['static']);
    if (start) return { kind: 'server', start, ...(install ? { install } : {}), ...(build ? { build } : {}) };
    if (root && inside(root)) return { kind: 'static', roots: [root], ...(install ? { install } : {}), ...(build ? { build } : {}) };
    return { kind: 'none', reason: '.pac/preview.json necesita «start» (un servidor) o «static» (una carpeta)' };
  }
  if (f.has('package.json')) {
    const pkg = json(f.read('package.json'));
    if (!pkg) return { kind: 'none', reason: 'package.json no es un objeto JSON válido' };
    const scripts = (typeof pkg['scripts'] === 'object' && pkg['scripts'] !== null ? pkg['scripts'] : {}) as Record<string, unknown>;
    const hasDeps = ['dependencies', 'devDependencies'].some((k) => typeof pkg[k] === 'object' && pkg[k] !== null && Object.keys(pkg[k] as object).length > 0);
    const install = hasDeps ? (f.has('package-lock.json') ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund') : undefined;
    const build = str(scripts['build']) ? 'npm run build' : undefined;
    if (str(scripts['start'])) return { kind: 'server', start: 'npm run start', ...(install ? { install } : {}), ...(build ? { build } : {}) };
    if (build) return { kind: 'static', roots: ['dist', 'build', 'out'], ...(install ? { install } : {}), build };
    if (f.has('index.html')) return { kind: 'static', roots: ['.'], ...(install ? { install } : {}) };
    return { kind: 'none', reason: 'package.json sin «start» ni «build», y sin index.html' };
  }
  if (f.has('index.html')) return { kind: 'static', roots: ['.'] };
  return { kind: 'none', reason: 'No hay index.html, package.json ni .pac/preview.json en la raíz' };
}
