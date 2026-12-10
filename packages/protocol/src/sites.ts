import type { Tile } from './game.ts';
import { Cell, cellAt, levelAt } from './worldgen.ts';
import type { WorldMap } from './worldgen.ts';

/**
 * Where buildings go. Sites are tiles relative to the base centre, as in the
 * events; the bridge picks them, the client only draws what it is told.
 */

/** Space between two buildings' tiles: big buildings nearly fill theirs. */
export const SITE_GAP = 3;
/** The townhall ship stands here (relative), and its camp around it: no building there. */
export const CAMP: Readonly<Tile> = { x: 0, z: 1.4 };
const CAMP_CLEAR = 3;
/** Room left free around each port. */
const PORT_CLEAR = 2.5;

/** Where each port stands (absolute tiles): the harbor, and the next stretch of coast for GitHub's. */
export function portTiles(m: WorldMap): { preview: Tile; github: Tile } {
  const z = Math.min(m.d - 1, m.harbor.z + 3);
  let x = m.base.x;
  while (x < m.w - 1 && cellAt(m, x + 1, z) !== Cell.Sea) x++;
  return { preview: m.harbor, github: { x, z } };
}

/**
 * The next building's site: the free tile nearest the camp, on dry flat land
 * at the clearing's height (the clearing first, then the meadows and woods
 * around it: trees give way), at least SITE_GAP from every other building.
 * `used`: the tiles already taken, relative. Undefined if the land is full.
 */
export function nextSite(m: WorldMap, used: readonly Tile[]): Tile | undefined {
  const home = levelAt(m, m.base.x, m.base.z);
  const ports = Object.values(portTiles(m)).map((p) => ({ x: p.x - m.base.x, z: p.z - m.base.z }));
  const flat = (x: number, z: number) => {
    const c = cellAt(m, x, z);
    return (c === Cell.Base || c === Cell.Meadow || c === Cell.Forest) && levelAt(m, x, z) === home;
  };
  const fits = (t: Tile) => {
    const x = m.base.x + t.x, z = m.base.z + t.z;
    // The tile and its four sides at the same height: no building on the edge of a slope.
    if (!flat(x, z) || !flat(x + 1, z) || !flat(x - 1, z) || !flat(x, z + 1) || !flat(x, z - 1)) return false;
    if (Math.hypot(t.x - CAMP.x, t.z - CAMP.z) < CAMP_CLEAR) return false;
    if (ports.some((p) => Math.hypot(t.x - p.x, t.z - p.z) < PORT_CLEAR)) return false;
    return used.every((u) => Math.hypot(t.x - u.x, t.z - u.z) >= SITE_GAP);
  };
  return outwards(Math.max(m.w, m.d)).find(fits);
}

const rings = new Map<number, Tile[]>();
/** Every tile within `reach` of the base, nearest first, then by angle (north first, clockwise): always the same order. */
function outwards(reach: number): Tile[] {
  let ring = rings.get(reach);
  if (ring) return ring;
  ring = [];
  for (let z = -reach; z <= reach; z++) for (let x = -reach; x <= reach; x++) ring.push({ x, z });
  ring.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || Math.atan2(a.x, -a.z) - Math.atan2(b.x, -b.z));
  rings.set(reach, ring);
  return ring;
}
