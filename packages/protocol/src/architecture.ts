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

/**
 * What stands on the roof: the building's emblem. Generic on purpose: things
 * from the kits, each easy to tell apart. A classifier takes at most 50 per
 * question, so past 50 this needs a tournament (see bridge/architect.ts).
 */
export const EMBLEMS = {
  nada: { description: 'Nada en el tejado', tags: [] },
  // Comida y cocina
  tomate: { description: 'Un tomate', tags: ['tomate', 'pomodoro', 'salsa', 'huerto'] },
  manzana: { description: 'Una manzana', tags: ['manzana', 'fruta', 'frutería', 'fruteria'] },
  sandia: { description: 'Una sandía', tags: ['sandía', 'sandia', 'verano'] },
  zanahoria: { description: 'Una zanahoria', tags: ['zanahoria', 'verdura', 'vegano', 'vegetariano'] },
  seta: { description: 'Una seta', tags: ['seta', 'hongo', 'bosque', 'monte'] },
  uvas: { description: 'Un racimo de uvas', tags: ['uva', 'vendimia', 'viñedo', 'vinedo'] },
  queso: { description: 'Un queso', tags: ['queso', 'quesería', 'queseria'] },
  pan: { description: 'Una barra de pan', tags: ['pan', 'panadería', 'panaderia', 'desayuno'] },
  pizza: { description: 'Una pizza', tags: ['pizza', 'pizzería', 'pizzeria', 'restaurante'] },
  hamburguesa: { description: 'Una hamburguesa', tags: ['hamburguesa', 'burger', 'comida rápida'] },
  sushi: { description: 'Una pieza de sushi', tags: ['sushi', 'japonés', 'japones'] },
  tarta: { description: 'Una tarta de cumpleaños', tags: ['tarta', 'cumpleaños', 'fiesta', 'celebra', 'aniversario'] },
  helado: { description: 'Un helado', tags: ['helado', 'heladería'] },
  donut: { description: 'Un dónut', tags: ['dónut', 'donut', 'dulce', 'pastelería'] },
  huevo: { description: 'Un huevo', tags: ['huevo', 'idea', 'incubadora', 'granja'] },
  pez: { description: 'Un pez', tags: ['pez', 'peces', 'pesca', 'acuario', 'mar'] },
  cafe: { description: 'Una taza de café', tags: ['café', 'cafe', 'cafetería', 'cafeteria'] },
  vino: { description: 'Una copa de vino', tags: ['vino', 'bodega', 'cata', 'sumiller'] },
  olla: { description: 'Una olla de cocina', tags: ['olla', 'cocina', 'receta', 'guiso', 'menú', 'menu'] },
  sarten: { description: 'Una sartén', tags: ['sartén', 'sarten', 'freír', 'cocinar'] },
  // Mar y piratas
  barco_pirata: { description: 'Un barco pirata', tags: ['pirata', 'corsario', 'aventura'] },
  cofre: { description: 'Un cofre del tesoro', tags: ['tesoro', 'cofre', 'premio', 'recompensa', 'ahorro'] },
  canon: { description: 'Un cañón', tags: ['cañón', 'canon', 'disparo', 'ataque'] },
  barril: { description: 'Un barril', tags: ['barril', 'cerveza', 'almacén', 'almacen', 'stock'] },
  botella: { description: 'Una botella', tags: ['botella', 'mensaje', 'bebida'] },
  palmera: { description: 'Una palmera', tags: ['palmera', 'playa', 'vacaciones', 'viaje', 'trópico', 'tropico', 'isla'] },
  bote: { description: 'Un bote de remos', tags: ['bote', 'remo', 'puerto', 'amarre'] },
  torre_vigia: { description: 'Una torre de vigía', tags: ['vigía', 'vigia', 'vigilancia', 'monitor', 'alerta', 'estado', 'servidor'] },
  velero: { description: 'Un velero', tags: ['velero', 'vela', 'regata', 'náutico', 'nautico'] },
  pesquero: { description: 'Un barco de pesca', tags: ['pesquero', 'pescador', 'capturas', 'lonja'] },
  carguero: { description: 'Un barco de carga con contenedores', tags: ['carga', 'contenedor', 'importación', 'exportación', 'logística', 'logistica'] },
  crucero: { description: 'Un crucero de pasajeros', tags: ['crucero', 'pasajeros', 'turismo'] },
  boya: { description: 'Una boya con bandera', tags: ['boya', 'oleaje', 'marea', 'costa'] },
  // Vehículos
  ambulancia: { description: 'Una ambulancia', tags: ['ambulancia', 'hospital', 'salud', 'médico', 'medico', 'urgencias', 'paciente'] },
  bomberos: { description: 'Un camión de bomberos', tags: ['bombero', 'incendio', 'fuego', 'emergencia'] },
  policia: { description: 'Un coche de policía', tags: ['policía', 'policia', 'denuncia', 'multa', 'seguridad'] },
  taxi: { description: 'Un taxi', tags: ['taxi', 'trayecto', 'viajero'] },
  furgoneta: { description: 'Una furgoneta de reparto', tags: ['reparto', 'envío', 'envio', 'pedido', 'domicilio', 'paquete', 'mensajería'] },
  camion_basura: { description: 'Un camión de la basura', tags: ['basura', 'reciclaje', 'residuos', 'limpieza'] },
  tractor: { description: 'Un tractor', tags: ['tractor', 'campo', 'cosecha', 'agricultura', 'granja'] },
  coche_carreras: { description: 'Un coche de carreras', tags: ['carrera', 'velocidad', 'rápido', 'rapido', 'competición'] },
  camion: { description: 'Un camión', tags: ['camión', 'camion', 'transporte', 'mudanza', 'flota'] },
  cono: { description: 'Un cono de tráfico', tags: ['cono', 'obras', 'tráfico', 'trafico', 'mantenimiento'] },
  locomotora: { description: 'Una locomotora de vapor', tags: ['tren', 'locomotora', 'ferrocarril', 'estación'] },
  tranvia: { description: 'Un tranvía', tags: ['tranvía', 'tranvia', 'autobús', 'autobus', 'ciudad', 'urbano'] },
  tren_bala: { description: 'Un tren de alta velocidad', tags: ['alta velocidad', 'ave', 'rendimiento', 'optimizar'] },
  // Castillo
  catapulta: { description: 'Una catapulta', tags: ['catapulta', 'lanzar', 'lanzamiento', 'despliegue'] },
  trebuchet: { description: 'Un trebuchet de asedio', tags: ['trebuchet', 'asedio', 'ataque'] },
  bandera: { description: 'Una bandera', tags: ['bandera', 'meta', 'objetivo', 'logro', 'evento'] },
  puerta_castillo: { description: 'La puerta de un castillo', tags: ['puerta', 'acceso', 'entrada', 'login', 'contraseña', 'contrasena'] },
} as const satisfies Record<string, CatalogEntry>;

/**
 * Whether it has a clock: decided apart from the emblem (as an emblem, the
 * clock wins everything to do with time). On a tower it is the tower's face;
 * on anything else it stands on the roof, if there is no emblem there.
 */
export const FACADES = {
  nada: { description: 'Sin reloj', tags: [] },
  reloj: { description: 'Un reloj: tiempo, horas, fechas, calendarios, temporizadores', tags: ['reloj', 'tiempo', 'hora', 'temporizador', 'pomodoro', 'calendario', 'fecha', 'cronómetro', 'cronometro', 'alarma', 'agenda', 'horario', 'turno', 'plazo', 'cuenta atrás'] },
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
