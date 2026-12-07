import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/**
 * The game's settings, chosen in its setup card: the model the agents use and
 * the language. Kept with the bridge's data (not per world). Keys are not
 * here: they go to the harness, which keeps them (see Harness.setKey).
 */
export interface Settings {
  /** `provider/model`; without it, PAC_MODEL or the harness's default. */
  model?: string;
  lang?: Lang;
}
export type Lang = 'es' | 'en';

export const isLang = (v: unknown): v is Lang => v === 'es' || v === 'en';

export function readSettings(file: string): Settings {
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    return {
      ...(typeof v['model'] === 'string' && /^[\w.-]+\/[\w./:@-]+$/.test(v['model']) ? { model: v['model'] } : {}),
      ...(isLang(v['lang']) ? { lang: v['lang'] } : {}),
    };
  } catch {
    return {};
  }
}

export function saveSettings(file: string, s: Settings): void {
  writeFileSync(`${file}.tmp`, JSON.stringify(s, null, 1));
  renameSync(`${file}.tmp`, file);
}
