import { t } from '@pac/protocol';
import type { Lang, Params } from '@pac/protocol';

/**
 * The language the bridge writes in (decisions, notices, the drone's
 * labels): the game's setting. Copy is Spanish in the code, looked up in
 * @pac/protocol's dictionary. Called `tr` here: `t` is taken in the bridge.
 */
let current: Lang = 'es';

export const bridgeLang = (): Lang => current;
export function setBridgeLang(l: Lang): void { current = l; }
export const tr = (es: string, p?: Params): string => t(current, es, p);
