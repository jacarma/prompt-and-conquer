import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/**
 * The game's settings (⚙): the model the agents use, the language, and how
 * many drones work at once. Kept with the bridge's data (not per world).
 * Providers are signed in with start.sh, not here.
 */
export interface Settings {
  /** `provider/model`; without it, PAC_MODEL or the harness's default. */
  model?: string;
  lang?: Lang;
  /** Drones (agents) working at once: 1 to 4. Without it, 2. */
  drones?: number;
}

export const MAX_DRONES = 4;
export const isDrones = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_DRONES;
export type Lang = 'es' | 'en';

export const isLang = (v: unknown): v is Lang => v === 'es' || v === 'en';

export function readSettings(file: string): Settings {
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    return {
      ...(typeof v['model'] === 'string' && /^[\w.-]+\/[\w./:@-]+$/.test(v['model']) ? { model: v['model'] } : {}),
      ...(isLang(v['lang']) ? { lang: v['lang'] } : {}),
      ...(isDrones(v['drones']) ? { drones: v['drones'] } : {}),
    };
  } catch {
    return {};
  }
}

export function saveSettings(file: string, s: Settings): void {
  writeFileSync(`${file}.tmp`, JSON.stringify(s, null, 1));
  renameSync(`${file}.tmp`, file);
}
