/**
 * Hand tuning of buildings, made in the studio (/estudio) and saved by the
 * bridge (buildings.json). Pure data, no three.js. Offsets are in tiles,
 * relative to where the assembly would put things on its own; a missing
 * value is no change, so an empty tuning is today's look.
 */

export interface BodyTune {
  /** Size multiplier for the whole body. */
  scale?: number;
  /** Never pick this body (a variant that doesn't fit its category). */
  off?: boolean;
  /** Where the emblem sits, from the top centre of the body. */
  emblem?: { dx?: number; dy?: number; dz?: number };
  /** Where the clock hangs, from its own spot on the front; `r` is its radius. */
  clock?: { dx?: number; dy?: number; dz?: number; r?: number };
}

export interface EmblemTune {
  /** Size multiplier. */
  scale?: number;
  /** Turn, in radians. */
  rot?: number;
  /** Raise or sink it (some models have empty space below). */
  dy?: number;
}

export interface Tuning {
  /** By body key (see bodyKey): one model, or a stack of them. */
  bodies: Record<string, BodyTune>;
  /** By emblem model path. */
  emblems: Record<string, EmblemTune>;
}

export const emptyTuning = (): Tuning => ({ bodies: {}, emblems: {} });

/** A body's identity for tuning: its models, bottom to top. */
export const bodyKey = (models: readonly string[]): string => models.join('+');

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined;

function pick<T extends object>(v: unknown, fields: Record<string, [number, number]>): T | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const out: Record<string, number> = {};
  for (const [k, [lo, hi]] of Object.entries(fields)) {
    const n = num((v as Record<string, unknown>)[k], lo, hi);
    if (n !== undefined) out[k] = n;
  }
  return Object.keys(out).length ? (out as T) : undefined;
}

/** Anything from the network, made safe: unknown keys dropped, numbers clamped. */
export function readTuning(v: unknown): Tuning {
  const t = emptyTuning();
  if (typeof v !== 'object' || v === null) return t;
  const r = v as { bodies?: unknown; emblems?: unknown };
  if (typeof r.bodies === 'object' && r.bodies !== null) {
    for (const [key, raw] of Object.entries(r.bodies)) {
      if (typeof raw !== 'object' || raw === null) continue;
      const b: BodyTune = {};
      const scale = num((raw as BodyTune).scale, 0.3, 3); if (scale !== undefined) b.scale = scale;
      if ((raw as BodyTune).off === true) b.off = true;
      const e = pick<NonNullable<BodyTune['emblem']>>((raw as BodyTune).emblem, { dx: [-1, 1], dy: [-2, 2], dz: [-1, 1] }); if (e) b.emblem = e;
      const c = pick<NonNullable<BodyTune['clock']>>((raw as BodyTune).clock, { dx: [-1, 1], dy: [-3, 3], dz: [-1, 1], r: [0.03, 0.4] }); if (c) b.clock = c;
      if (Object.keys(b).length) t.bodies[key] = b;
    }
  }
  if (typeof r.emblems === 'object' && r.emblems !== null) {
    for (const [key, raw] of Object.entries(r.emblems)) {
      const e = pick<EmblemTune>(raw, { scale: [0.2, 4], rot: [-7, 7], dy: [-1, 1] });
      if (e) t.emblems[key] = e;
    }
  }
  return t;
}
