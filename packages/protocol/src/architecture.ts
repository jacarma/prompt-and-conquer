/**
 * What a building can look like: a closed catalog, so whoever picks (keywords
 * or a classifier) can only pick from it, and the client can always build it.
 * Descriptions are what a classifier reads; tags are what the keyword
 * fallback matches. Ids are stable: they travel in events.
 */

export interface CatalogEntry {
  /** What it is, in a few words: a classifier compares the order against this. */
  description: string;
  /** Lowercase words or stems that point to it, for the keyword fallback. */
  tags: string[];
}

/** The body of the building. */
export const BASES = {
  tienda: { description: 'Tienda o local a pie de calle: algo que se usa o se compra, una página o una herramienta sencilla', tags: ['tienda', 'página', 'pagina', 'web', 'landing', 'formulario', 'lista', 'escaparate', 'vitrina', 'catálogo', 'catalogo'] },
  casa: { description: 'Casa: algo personal, doméstico o pequeño, para una persona o una familia', tags: ['casa', 'personal', 'familia', 'hogar', 'diario', 'notas', 'receta', 'compra'] },
  oficina: { description: 'Edificio de oficinas o rascacielos: un servicio, un backend, una API o algo de empresa', tags: ['api', 'backend', 'servicio', 'servidor', 'empresa', 'endpoint', 'microservicio'] },
  torre: { description: 'Torre: algo que vigila, mide, avisa o marca el tiempo; con reloj es un campanario', tags: ['torre', 'tiempo', 'reloj', 'hora', 'temporizador', 'calendario', 'fecha', 'alarma', 'aviso', 'monitor', 'vigila'] },
  castillo: { description: 'Castillo: seguridad, acceso, usuarios, permisos, defensa', tags: ['login', 'autentic', 'contraseñ', 'permisos', 'seguridad', 'acceso', 'roles', 'defensa'] },
  bloque: { description: 'Bloque de pisos: muchas partes juntas, datos, un almacén o algo grande y ordenado', tags: ['datos', 'base de datos', 'sql', 'almacén', 'almacen', 'inventario', 'registro', 'archivo'] },
} as const satisfies Record<string, CatalogEntry>;

/** What stands on the roof: the building's emblem. */
export const EMBLEMS = {
  nada: { description: 'Nada en el tejado', tags: [] },
  tomate: { description: 'Un tomate', tags: ['tomate', 'pomodoro', 'salsa'] },
  manzana: { description: 'Una manzana', tags: ['manzana', 'fruta', 'apple'] },
  naranja: { description: 'Una naranja', tags: ['naranja', 'zumo'] },
  limon: { description: 'Un limón', tags: ['limón', 'limon', 'ácido'] },
  fresa: { description: 'Una fresa', tags: ['fresa'] },
  sandia: { description: 'Una sandía', tags: ['sandía', 'sandia', 'verano'] },
  pina: { description: 'Una piña', tags: ['piña', 'pina', 'tropical'] },
  platano: { description: 'Un plátano', tags: ['plátano', 'platano', 'banana'] },
  zanahoria: { description: 'Una zanahoria', tags: ['zanahoria', 'verdura', 'huerto'] },
  seta: { description: 'Una seta', tags: ['seta', 'hongo', 'bosque'] },
  queso: { description: 'Un queso', tags: ['queso'] },
  pan: { description: 'Una barra de pan', tags: ['pan', 'panadería', 'panaderia', 'desayuno'] },
  pizza: { description: 'Una pizza', tags: ['pizza', 'pizzería', 'pizzeria'] },
  hamburguesa: { description: 'Una hamburguesa', tags: ['hamburguesa', 'burger', 'comida rápida'] },
  donut: { description: 'Un dónut', tags: ['dónut', 'donut', 'dulce'] },
  tarta: { description: 'Una tarta de cumpleaños', tags: ['tarta', 'cumpleaños', 'fiesta', 'celebra', 'aniversario'] },
  helado: { description: 'Un helado', tags: ['helado', 'heladería'] },
  cafe: { description: 'Una taza de café', tags: ['café', 'cafe', 'cafetería', 'mañana'] },
  te: { description: 'Una taza de té', tags: ['té ', 'infusión'] },
  vino: { description: 'Una copa de vino', tags: ['vino', 'bodega', 'cata'] },
  olla: { description: 'Una olla: cocina, recetas, guisos', tags: ['olla', 'cocina', 'receta', 'guiso', 'menú semanal'] },
  pez: { description: 'Un pez: pesca, mar, acuario', tags: ['pez', 'pesca', 'acuario', 'mar'] },
  huevo: { description: 'Un huevo: algo que empieza o está por nacer', tags: ['huevo', 'idea', 'incubadora'] },
  bandera: { description: 'Una bandera: un objetivo, una meta, un logro o un evento', tags: ['bandera', 'meta', 'objetivo', 'logro', 'evento', 'campeonato'] },
} as const satisfies Record<string, CatalogEntry>;

/** What hangs on the front. */
export const FACADES = {
  nada: { description: 'Nada en la fachada', tags: [] },
  reloj: { description: 'Un reloj: tiempo, horas, fechas, calendarios, temporizadores', tags: ['reloj', 'tiempo', 'hora', 'temporizador', 'pomodoro', 'calendario', 'fecha', 'cronómetro', 'cronometro', 'alarma', 'agenda'] },
} as const satisfies Record<string, CatalogEntry>;

export type BaseId = keyof typeof BASES;
export type EmblemId = keyof typeof EMBLEMS;
export type FacadeId = keyof typeof FACADES;

/** How a building looks. `size` (1–4) grows with the work that went into it. */
export interface Design {
  base: BaseId;
  emblem: EmblemId;
  facade: FacadeId;
  size: 1 | 2 | 3 | 4;
}

export const isBase = (v: unknown): v is BaseId => typeof v === 'string' && Object.hasOwn(BASES, v);
export const isEmblem = (v: unknown): v is EmblemId => typeof v === 'string' && Object.hasOwn(EMBLEMS, v);
export const isFacade = (v: unknown): v is FacadeId => typeof v === 'string' && Object.hasOwn(FACADES, v);

/** Lines changed → size: a small page stays small, a big component is tall. */
export function sizeFor(lines: number): Design['size'] {
  return lines < 150 ? 1 : lines < 500 ? 2 : lines < 1500 ? 3 : 4;
}
