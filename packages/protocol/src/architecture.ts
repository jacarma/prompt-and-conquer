/**
 * What a building can look like: a closed catalog, so whoever picks (the
 * agent's model, a classifier or keywords) can only pick from it, and the
 * client can always build it. Ids are stable (they travel in events) and in
 * English: the models that pick read English best. Descriptions only where
 * an id needs them; tags are what the keyword fallback matches.
 */

export interface CatalogEntry {
  /** What it is, when the id alone could be misread: a model or a classifier reads it. */
  description?: string;
  /** Lowercase words or stems that point to it, for the keyword fallback (the id's own words count too). */
  tags: string[];
}

export interface EmblemEntry extends CatalogEntry {
  /** Its model under public/models (Kenney kits, CC0), without .glb. */
  model: string;
}

/** The body of the building. Every base needs its description: it is what ties a building to software. */
export const BASES = {
  shop: { description: 'A street shop: something people use or buy, a page or a simple tool', tags: ['tienda', 'página', 'pagina', 'web', 'landing', 'formulario', 'form', 'lista', 'escaparate', 'storefront', 'catálogo', 'catalogo', 'catalog'] },
  house: { description: 'A house: something personal, domestic or small, for one person or a family', tags: ['casa', 'personal', 'familia', 'family', 'hogar', 'home', 'diario', 'diary', 'notas', 'notes', 'receta', 'recipe'] },
  office: { description: 'An office building or skyscraper: a service, a backend, an API, something for a company', tags: ['api', 'backend', 'servicio', 'service', 'servidor', 'server', 'empresa', 'company', 'endpoint', 'microservicio', 'microservice'] },
  tower: { description: 'A castle tower: something that keeps or marks time; with a clock it is a clock tower', tags: ['torre', 'tiempo', 'time', 'reloj', 'clock', 'hora', 'temporizador', 'timer', 'calendario', 'calendar', 'fecha', 'date', 'alarma', 'alarm'] },
  castle: { description: 'A castle: security, access, users, permissions, defence', tags: ['castillo', 'login', 'autentic', 'auth', 'contraseñ', 'password', 'permisos', 'permission', 'seguridad', 'security', 'acceso', 'access', 'roles', 'defensa', 'defense'] },
  apartments: { description: 'A block of flats: many parts together, data, storage, something big and orderly', tags: ['bloque', 'datos', 'data', 'base de datos', 'database', 'sql', 'almacén', 'almacen', 'storage', 'inventario', 'inventory', 'registro', 'archivo', 'archive'] },
  rocket: { description: 'A rocket on its pad: deploying, releasing, publishing, launching something', tags: ['cohete', 'despliegue', 'deploy', 'desplegar', 'release', 'publicar', 'publish', 'lanzamiento', 'launch', 'producción', 'produccion', 'production'] },
  hangar: { description: 'A hangar, a workshop or factory: where things are made or processed. Automations, scripts and bots; converters, generators and importers; background processing, workers, jobs and queues; builds, CI, pipelines and containers', tags: ['hangar', 'taller', 'workshop', 'fábrica', 'fabrica', 'factory', 'automatiza', 'automation', 'script', 'bot', 'procesa', 'process', 'convert', 'generador', 'generator', 'importaci', 'importador', 'importer', 'lote', 'batch', 'build', 'compilar', 'compile', 'pipeline', 'ci', 'contenedor', 'container', 'docker', 'empaquetar', 'package', 'cola', 'queue', 'worker', 'tarea programada', 'cron', 'job'] },
  tech_tower: { description: 'A technical tower, a lattice mast: messages, notifications, email, chat, websockets, webhooks, talking to outside services', tags: ['antena', 'torre técnica', 'mástil', 'mast', 'notificaci', 'notification', 'aviso', 'correo', 'email', 'mensaje', 'message', 'chat', 'websocket', 'webhook', 'integraci', 'integration', 'sms', 'push'] },
  lab: { description: 'A round research module: experiments, prototypes, AI and machine learning, analysis, science', tags: ['laboratorio', 'experimento', 'experiment', 'prototipo', 'prototype', 'ia', 'ai', 'llm', 'modelo', 'machine learning', 'análisis', 'analisis', 'analysis', 'ciencia', 'science', 'investigaci', 'research'] },
  watchtower: { description: 'A stone watchtower: watching over things, monitoring, logs, metrics, alerts, health checks', tags: ['vigía', 'vigia', 'vigila', 'monitor', 'log', 'métrica', 'metrica', 'metric', 'alerta', 'alert', 'salud', 'health', 'estado', 'status', 'observab', 'uptime'] },
} as const satisfies Record<string, CatalogEntry>;

/** Tags for an emblem: its words in Spanish and any others that point to it. */
const e = (model: string, tags: string, description?: string): EmblemEntry => ({ model, tags: tags ? tags.split(',').map((t) => t.trim()) : [], ...(description ? { description } : {}) });

/**
 * What stands on the roof: the building's emblem. Things from the kits, each
 * easy to tell apart from far away. Ids are English and plain: the id is all
 * a model reads, unless a description says more.
 */
export const EMBLEMS = {
  none: e('', '', 'Nothing on the roof'),
  // Fruit and vegetables
  tomato: e('food/tomato', 'tomate, pomodoro, salsa, huerto'),
  apple: e('food/apple', 'manzana, fruta, frutería, fruteria, fruit'),
  pear: e('food/pear', 'pera'),
  banana: e('food/banana', 'plátano, platano, banana'),
  orange: e('food/orange', 'naranja, zumo, juice'),
  lemon: e('food/lemon', 'limón, limon, ácido'),
  cherries: e('food/cherries', 'cereza'),
  strawberry: e('food/strawberry', 'fresa'),
  grapes: e('food/grapes', 'uva, vendimia, viñedo, vinedo'),
  watermelon: e('food/watermelon', 'sandía, sandia, verano, summer'),
  pineapple: e('food/pineapple', 'piña, pina, tropical'),
  coconut: e('food/coconut', 'coco'),
  avocado: e('food/avocado', 'aguacate'),
  carrot: e('food/carrot', 'zanahoria, verdura, vegetable, vegano, vegan, vegetariano'),
  broccoli: e('food/broccoli', 'brócoli, brocoli, sano, healthy'),
  cabbage: e('food/cabbage', 'col, repollo, lechuga, lettuce'),
  corn: e('food/corn', 'maíz, maiz, mazorca'),
  eggplant: e('food/eggplant', 'berenjena'),
  bell_pepper: e('food/paprika', 'pimiento'),
  chili: e('food/pepper', 'guindilla, chile, picante, spicy'),
  onion: e('food/onion', 'cebolla, capas, layers'),
  radish: e('food/radish', 'rábano, rabano'),
  pumpkin: e('food/pumpkin', 'calabaza, halloween, otoño, autumn'),
  mushroom: e('food/mushroom', 'seta, hongo, champiñón'),
  // Bakery and sweets
  baguette: e('food/loaf-baguette', 'pan, barra, panadería, panaderia, bread, bakery'),
  bread_loaf: e('food/loaf', 'hogaza, pan de molde, tostada, toast'),
  croissant: e('food/croissant', 'cruasán, desayuno, breakfast'),
  birthday_cake: e('food/cake-birthday', 'tarta, cumpleaños, birthday, fiesta, party, celebra, aniversario, anniversary'),
  cupcake: e('food/cupcake', 'magdalena, repostería'),
  muffin: e('food/muffin', 'bollo'),
  donut: e('food/donut-sprinkles', 'dónut, rosquilla, dulce, sweet, pastelería, pastry'),
  cookie: e('food/cookie-chocolate', 'galleta, cookies'),
  pie: e('food/pie', 'pastel, empanada, tarta de manzana'),
  pancakes: e('food/pancakes', 'tortitas, crepes, brunch'),
  waffle: e('food/waffle', 'gofre, cuadrícula, grid'),
  gingerbread_man: e('food/ginger-bread', 'galleta de jengibre, navidad, christmas, muñeco'),
  chocolate_bar: e('food/chocolate-wrapper', 'chocolate, tableta, chocolatina'),
  lollipop: e('food/lollypop', 'piruleta, caramelo, candy, chuche'),
  ice_cream: e('food/ice-cream', 'helado, heladería, cucurucho'),
  popsicle: e('food/popsicle-chocolate', 'polo, helado de palo'),
  sundae: e('food/sundae', 'copa de helado, postre, dessert'),
  honey: e('food/honey', 'miel, abeja, bee, colmena'),
  // Meals
  pizza: e('food/pizza', 'pizza, pizzería, pizzeria, restaurante, restaurant'),
  burger: e('food/burger-cheese-double', 'hamburguesa, burger, comida rápida, fast food'),
  hot_dog: e('food/hot-dog', 'perrito caliente, salchicha'),
  fries: e('food/fries', 'patatas fritas, papas'),
  taco: e('food/taco', 'taco, mexicano, mexican'),
  sandwich: e('food/sandwich', 'sándwich, bocadillo, emparedado'),
  sub_sandwich: e('food/sub', 'bocata, baguette rellena, delivery'),
  sushi: e('food/sushi-salmon', 'sushi, japonés, japones, japanese'),
  maki_roll: e('food/maki-salmon', 'maki, rollo'),
  rice_ball: e('food/rice-ball', 'onigiri, arroz, rice'),
  dim_sum: e('food/dim-sum', 'dim sum, chino, chinese, dumpling'),
  takeout_box: e('food/chinese', 'comida para llevar, takeaway, fideos, noodles'),
  ramen: e('food/bowl-broth', 'ramen, sopa de fideos, cuenco'),
  soup: e('food/bowl-soup', 'sopa, caldo'),
  cereal_bowl: e('food/bowl-cereal', 'cereales, desayuno'),
  salad: e('food/salad', 'ensalada, dieta, diet, nutrici'),
  skewer: e('food/skewer-vegetables', 'brocheta, pincho, barbacoa, bbq'),
  roast_turkey: e('food/turkey', 'pavo, asado, acción de gracias, cena, dinner'),
  ham: e('food/whole-ham', 'jamón, jamon, embutido'),
  cheese: e('food/cheese', 'queso, quesería, queseria'),
  egg: e('food/egg', 'huevo, idea, incubadora, incubator, granja, farm'),
  fried_egg: e('food/egg-cooked', 'huevo frito'),
  fish: e('food/fish', 'pez, peces, pescado, pesca, fishing, acuario, aquarium, mar, sea'),
  mussel: e('food/mussel-open', 'mejillón, marisco, seafood'),
  takeaway_tray: e('food/styrofoam-dinner', 'táper, tupper, comida preparada, menú del día', 'A takeaway food tray'),
  pizza_box: e('food/pizza-box', 'caja de pizza, pedido, order, domicilio'),
  // Drinks
  coffee: e('food/cup-coffee', 'café, cafe, cafetería, cafeteria'),
  tea: e('food/cup-tea', 'té, infusión, merienda'),
  mug: e('food/mug', 'taza, jarra'),
  frappe: e('food/frappe', 'batido, smoothie, granizado'),
  cocktail: e('food/cocktail', 'cóctel, coctel, bar, copa'),
  soda: e('food/soda-glass', 'refresco, pajita'),
  soda_can: e('food/soda-can', 'lata, refresco'),
  wine_glass: e('food/glass-wine', 'vino, wine, bodega, cata, sumiller'),
  wine_bottle: e('food/wine-red', 'botella de vino, tinto'),
  milk_carton: e('food/carton', 'leche, milk, brick, lácteo'),
  ketchup: e('food/bottle-ketchup', 'kétchup, salsa de tomate'),
  mustard: e('food/bottle-musterd', 'mostaza'),
  olive_oil: e('food/bottle-oil', 'aceite, oliva'),
  peanut_butter: e('food/peanut-butter', 'mantequilla de cacahuete, bote, tarro, jar'),
  // Kitchen
  stew_pot: e('food/pot-stew', 'olla, cocina, kitchen, receta, recipe, guiso, menú, menu'),
  frying_pan: e('food/frying-pan', 'sartén, sarten, freír, cocinar, cook'),
  steamer: e('food/steamer', 'vaporera, bambú, vapor'),
  tajine: e('food/tajine-lid', 'tajín, marroquí'),
  mortar: e('food/mortar-pestle', 'mortero, majar, farmacia, pharmacy, botica'),
  pepper_mill: e('food/pepper-mill', 'molinillo, especias, spices'),
  rolling_pin: e('food/rollingPin', 'rodillo, amasar, masa'),
  whisk: e('food/whisk', 'batidor, varillas, mezclar, mix'),
  knife_block: e('food/knife-block', 'cuchillos, chef'),
  // Sea and pirates
  pirate_ship: e('pirate/ship-pirate-large', 'pirata, corsario, aventura, adventure'),
  ghost_ship: e('pirate/ship-ghost', 'barco fantasma, fantasma, ghost, zombi, abandonado, legacy'),
  treasure_chest: e('pirate/chest', 'tesoro, cofre, premio, prize, recompensa, reward, ahorro, savings'),
  cannon: e('pirate/cannon', 'cañón, canon, disparo, ataque, attack'),
  cannonball: e('pirate/cannon-ball', 'bala de cañón, bomba, bomb'),
  barrel: e('pirate/barrel', 'barril, cerveza, beer, almacén, stock'),
  crate: e('pirate/crate', 'caja, cajón, envío, mercancía, goods'),
  crate_of_bottles: e('pirate/crate-bottles', 'botellas, licorería, bebidas, drinks'),
  bottle: e('pirate/bottle-large', 'botella, mensaje en una botella, bebida'),
  pirate_flag: e('pirate/flag-pirate', 'bandera pirata, calavera, skull, hacker, peligro, danger'),
  shovel: e('pirate/tool-shovel', 'pala, cavar, dig, excavar, jardín, garden'),
  palm_tree: e('pirate/palm-straight', 'palmera, playa, beach, vacaciones, holidays, viaje, travel, trópico, isla, island'),
  rowboat: e('pirate/boat-row-small', 'bote, remo, puerto, amarre'),
  lookout_tower: e('pirate/tower-watch', 'torre de vigía, vigilancia, monitor, alerta, alert, estado, servidor'),
  sailboat: e('watercraft/boat-sail-a', 'velero, vela, regata, náutico, nautico, sailing'),
  fishing_boat: e('watercraft/boat-fishing-small', 'pesquero, pescador, capturas, lonja'),
  cargo_ship: e('watercraft/ship-cargo-a', 'barco de carga, carguero, contenedor, container, importación, exportación, logística, logistics'),
  cruise_ship: e('watercraft/ship-ocean-liner', 'crucero, pasajeros, passengers, turismo, tourism'),
  speedboat: e('watercraft/boat-speed-a', 'lancha, lancha motora, rápido, fast'),
  airboat: e('watercraft/boat-fan', 'hidrodeslizador, ventilador, pantano, swamp'),
  tugboat: e('watercraft/boat-tug-a', 'remolcador, remolcar, tow, arrastrar'),
  houseboat: e('watercraft/boat-house-d', 'casa flotante, barcaza'),
  shipping_container: e('watercraft/cargo-container-a', 'contenedor, container, docker, carga'),
  buoy: e('watercraft/buoy-flag', 'boya, oleaje, marea, tide, costa, coast'),
  finish_gate: e('watercraft/gate-finish', 'meta, arco de meta, carrera, race, finish, final'),
  arrow_sign: e('watercraft/arrow-standing', 'flecha, dirección, direction, señal, sign, navegación, navigation'),
  // Road
  ambulance: e('car/ambulance', 'ambulancia, hospital, salud, health, médico, medico, doctor, urgencias, emergency, paciente, patient'),
  fire_truck: e('car/firetruck', 'bombero, firefighter, incendio, fuego, fire, emergencia'),
  police_car: e('car/police', 'policía, policia, police, denuncia, multa, fine'),
  taxi: e('car/taxi', 'taxi, trayecto, ride, viajero'),
  delivery_van: e('car/delivery', 'reparto, delivery, envío, envio, shipping, pedido, order, domicilio, paquete, parcel, mensajería'),
  garbage_truck: e('car/garbage-truck', 'basura, garbage, reciclaje, recycling, residuos, limpieza, cleanup'),
  tractor: e('car/tractor', 'tractor, campo, cosecha, harvest, agricultura, farming, granja, farm'),
  bulldozer: e('car/tractor-shovel', 'excavadora, pala, obras, construcción, construction, demoler, refactor'),
  race_car: e('car/race', 'carrera, coche de carreras, velocidad, speed, rápido, rapido, competición, competition'),
  future_car: e('car/race-future', 'futuro, futurista, future, eléctrico, electric'),
  sports_car: e('car/hatchback-sports', 'deportivo, coche, car'),
  sedan: e('car/sedan', 'turismo, coche familiar'),
  suv: e('car/suv-luxury', 'todoterreno, lujo, luxury'),
  van: e('car/van', 'furgoneta, furgo, minibús'),
  truck: e('car/truck', 'camión, camion, transporte, transport, mudanza, moving, flota, fleet'),
  go_kart: e('car/kart-oobi', 'kart, juego, game, karting', 'A go-kart with a little alien driver'),
  traffic_cone: e('car/cone', 'cono, obras, tráfico, trafico, traffic, mantenimiento, maintenance, en construcción, wip'),
  cardboard_box: e('car/box', 'caja de cartón, paquete, package, mudanza, embalaje'),
  // Rail
  steam_locomotive: e('train/train-locomotive-a', 'tren, train, locomotora, ferrocarril, railway, estación, station, vapor, steam'),
  diesel_locomotive: e('train/train-diesel-a', 'diésel, mercancías, freight'),
  tram: e('train/train-tram-classic', 'tranvía, tranvia, autobús, autobus, bus, ciudad, city, urbano, urban'),
  modern_tram: e('train/train-tram-modern', 'tranvía moderno, metro ligero'),
  bullet_train: e('train/train-electric-bullet-a', 'alta velocidad, high speed, ave, rendimiento, performance, optimizar, optimize'),
  subway_train: e('train/train-electric-subway-a', 'metro, subway, suburbano, underground'),
  commuter_train: e('train/train-electric-city-a', 'cercanías, tren de cercanías, commute'),
  double_decker_train: e('train/train-electric-double-a', 'tren de dos pisos'),
  tank_wagon: e('train/train-carriage-tank', 'cisterna, vagón cisterna, combustible, fuel, petróleo, oil'),
  coal_wagon: e('train/train-carriage-coal', 'carbón, coal, mina, mine'),
  lumber_wagon: e('train/train-carriage-lumber', 'madera, troncos, aserradero, sawmill'),
  container_wagon: e('train/train-carriage-container-red', 'vagón de contenedores'),
  // Castle
  catapult: e('castle/siege-catapult', 'catapulta, lanzar, lanzamiento, launch, despliegue, deploy'),
  trebuchet: e('castle/siege-trebuchet', 'trebuchet, asedio, siege, ataque'),
  ballista: e('castle/siege-ballista', 'ballesta, balista, apuntar, aim, objetivo, target'),
  battering_ram: e('castle/siege-ram', 'ariete, romper, break, forzar, force, fuerza bruta, brute force'),
  siege_tower: e('castle/siege-tower', 'torre de asedio, escalar, scale, escalado'),
  flag: e('castle/flag', 'bandera, meta, goal, objetivo, logro, achievement, evento, event'),
  banner: e('castle/flag-banner-short', 'estandarte, pendón, marca, brand, branding, escudo'),
  castle_gate: e('pirate/castle-gate', 'puerta, door, acceso, access, entrada, entry, login, contraseña, contrasena, password'),
  portcullis: e('castle/metal-gate', 'rastrillo, verja, reja, bloqueo, block, firewall, cortafuegos'),
  // Space
  astronaut: e('space/astronautA', 'astronauta, espacio, space, explorador, explorer, onboarding'),
  alien: e('space/alien', 'alienígena, extraterrestre, marciano, desconocido, unknown, invitado, guest'),
  rover: e('space/rover', 'vehículo explorador, explorar, explore, marte, mars, robot'),
  satellite_dish: e('space/satelliteDish_detailed', 'antena, antenna, antena parabólica, satélite, satellite, señal, signal, radar, emisión, broadcast, comunicaci, telecom'),
  radio_beacon: e('space/machine_wireless', 'baliza, beacon, wifi, inalámbrico, wireless, iot, sensor'),
  rocket: e('space/rocket_topA', 'cohete, rocket, lanzar, despegue', 'The nose cone of a rocket'),
  cargo_spaceship: e('space/craft_cargoA', 'nave de carga, carguero espacial, transportar'),
  mining_spaceship: e('space/craft_miner', 'nave minera, minería, mining, extraer, extract, scraping'),
  racing_spaceship: e('space/craft_racer', 'nave de carreras'),
  starfighter: e('space/craft_speederD', 'nave espacial, caza, spaceship, starship'),
  space_speeder: e('space/craft_speederA', 'nave rápida, deslizador'),
  turret: e('space/turret_double', 'torreta, defensa, defense, protección'),
  laser_cannon: e('space/turret_single', 'cañón láser, láser, laser'),
  meteor: e('space/meteor_detailed', 'meteorito, asteroide, asteroid, impacto, impact, caos, chaos'),
  crystals: e('space/rock_crystals', 'cristales, cristal, gema, gem, joya, jewel, mineral, valioso'),
  big_crystal: e('space/rock_crystalsLargeA', 'cristal grande, cuarzo, quartz'),
  generator: e('space/machine_generatorLarge', 'generador, energía, energy, electricidad, power, batería, battery'),
  fuel_tank: e('space/machine_barrelLarge', 'depósito, tanque, tank, combustible'),
  monorail: e('space/monorail_trainFront', 'monorraíl, monorail, tren futurista'),
  computer: e('station/computer-screen', 'ordenador, computer, pc, terminal, consola, console, pantalla, screen, monitor'),
  // Furniture: home and everyday life. No tags that start common words in orders («planta» is «plantilla», «compra» any shop).
  laptop: e('furniture/laptop', 'portátil, laptop, notebook, teletrabajo, remote work, oficina en casa'),
  double_bed: e('furniture/bedDouble', 'cama de matrimonio, habitación, room, reserva, booking, airbnb, casa rural'),
  bunk_bed: e('furniture/bedBunk', 'litera, albergue, hostel, campamento, habitación compartida'),
  bathtub: e('furniture/bathtub', 'bañera, baño, spa, relax, bienestar, wellness, higiene'),
  books: e('furniture/books', 'libro, libros, books, lectura, biblioteca, library, documentación, docs, wiki'),
  potted_plant: e('furniture/pottedPlant', 'maceta, plantas, houseplant, riego, jardinería de interior'),
  radio: e('furniture/radio', 'radio, podcast, emisora, noticias, news'),
  speaker: e('furniture/speaker', 'altavoz, speaker, audio, música, musica, music, sonido, playlist'),
  retro_tv: e('furniture/televisionVintage', 'tele, televisión, television, tv, vídeo, video, streaming, series, cine, películas, movies'),
  washing_machine: e('furniture/washer', 'lavadora, colada, laundry, lavandería, tintorería'),
  fridge: e('furniture/kitchenFridge', 'nevera, frigorífico, fridge, despensa, caducidad, inventario de comida'),
  sofa: e('furniture/loungeSofa', 'sofá, sofa, salón, hogar, home, descanso, muebles, furniture'),
  office_chair: e('furniture/chairDesk', 'silla, oficina, office, coworking, empleo, jobs, rrhh, recursos humanos'),
  trash_can: e('furniture/trashcan', 'papelera, borrar, eliminar, delete, trash, deshacer, undo'),
  table_lamp: e('furniture/lampSquareTable', 'lámpara, lampara, lamp, luz, light, iluminación, modo oscuro, dark mode, noche'),
  ceiling_fan: e('furniture/ceilingFan', 'ventilador, ventilación, refrigeración, cooling, aire acondicionado, clima'),
  stargate: e('space/gate_complex', 'portal, puerta estelar, teletransporte, teleport, redirección, redirect, proxy'),
  fossil: e('space/bones', 'huesos, fósil, dinosaurio, dinosaur, arqueología, antiguo'),
  // Nature
  pine_tree: e('nature/tree_pineRoundA', 'pino, árbol, tree, abeto, navidad'),
  oak_tree: e('nature/tree_oak', 'roble, árbol, bosque, forest'),
  round_tree: e('nature/tree_default', 'árbol, parque, park, verde, green, ecología, ecology'),
  autumn_tree: e('nature/tree_default_fall', 'otoño, autumn, fall, hojas, leaves'),
  tall_palm: e('nature/tree_palmTall', 'palmera alta, oasis'),
  cactus: e('nature/cactus_tall', 'cactus, desierto, desert, seco, dry, pincha'),
  bamboo: e('nature/crops_bambooStageB', 'bambú, bambu, panda'),
  corn_plant: e('nature/crops_cornStageD', 'maizal, cultivo, crop, planta, crecer, grow'),
  wheat: e('nature/crops_wheatStageB', 'trigo, cereal, campo, cosecha, harvest'),
  melon: e('nature/crop_melon', 'melón, melon'),
  red_flower: e('nature/flower_redA', 'flor, flower, floristería, florist, ramo, regalo, gift'),
  purple_flower: e('nature/flower_purpleA', 'lirio, violeta, lila'),
  yellow_flower: e('nature/flower_yellowA', 'flor amarilla, primavera, spring, girasol'),
  toadstool: e('nature/mushroom_red', 'seta roja, amanita, seta venenosa, veneno, poison, magia, magic'),
  mushrooms: e('nature/mushroom_tanGroup', 'setas, champiñones, bosque, monte'),
  tent: e('nature/tent_detailedOpen', 'tienda de campaña, camping, acampada, excursión, hiking'),
  campfire: e('nature/campfire_logs', 'hoguera, fogata, fuego de campamento, campamento, camp'),
  log_pile: e('nature/log_stack', 'leña, troncos, madera, wood, pila, stack'),
  tree_stump: e('nature/stump_round', 'tocón, talar, cortar, cut'),
  canoe: e('nature/canoe', 'canoa, piragua, kayak, río, river'),
  bed: e('nature/bed', 'cama, dormir, sleep, sueño, descanso, rest, hotel, alojamiento'),
  stone_head: e('nature/statue_head', 'cabeza de piedra, estatua, statue, moái, misterio, mystery, rostro, face'),
  obelisk: e('nature/statue_obelisk', 'obelisco, monumento, monument, egipto'),
  column: e('nature/statue_column', 'columna, pilar, pillar, clásico, griego, greek, museo, museum'),
  stone_ring: e('nature/statue_ring', 'anillo de piedra, círculo, ring, ciclo, cycle, bucle, loop'),
  signpost: e('nature/sign', 'cartel, letrero, señal, sign, indicación, guía, guide'),
  rock_spire: e('nature/rock_tallB', 'roca, peña, piedra, stone, montaña, mountain, escalada, climbing'),
  flower_pot: e('nature/pot_small', 'maceta, planta, plant, jardinería, gardening'),
} as const satisfies Record<string, EmblemEntry>;

/**
 * Whether it has a clock: decided apart from the emblem (as an emblem, the
 * clock wins everything to do with time). On a tower it is the tower's face;
 * on anything else it stands on the roof, if there is no emblem there.
 */
export const FACADES = {
  none: { description: 'No clock', tags: [] },
  clock: { description: 'A clock: time, hours, dates, calendars, timers', tags: ['reloj', 'clock', 'tiempo', 'time', 'hora', 'hour', 'temporizador', 'timer', 'pomodoro', 'calendario', 'calendar', 'fecha', 'date', 'cronómetro', 'cronometro', 'stopwatch', 'alarma', 'alarm', 'agenda', 'horario', 'schedule', 'turno', 'shift', 'plazo', 'deadline', 'cuenta atrás', 'countdown'] },
} as const satisfies Record<string, CatalogEntry>;

/**
 * The first catalog's ids (Spanish), and what they became. Worlds made before
 * the change are migrated once by the bridge (see bridge/src/migrate.ts).
 */
export const OLD_IDS = {
  base: { tienda: 'shop', casa: 'house', oficina: 'office', torre: 'tower', castillo: 'castle', bloque: 'apartments', antenna: 'tech_tower' },
  emblem: {
    nada: 'none', tomate: 'tomato', manzana: 'apple', sandia: 'watermelon', zanahoria: 'carrot', seta: 'mushroom', uvas: 'grapes', queso: 'cheese',
    pan: 'baguette', pizza: 'pizza', hamburguesa: 'burger', sushi: 'sushi', tarta: 'birthday_cake', helado: 'ice_cream', donut: 'donut', huevo: 'egg',
    pez: 'fish', cafe: 'coffee', vino: 'wine_glass', olla: 'stew_pot', sarten: 'frying_pan', barco_pirata: 'pirate_ship', cofre: 'treasure_chest',
    canon: 'cannon', barril: 'barrel', botella: 'bottle', palmera: 'palm_tree', bote: 'rowboat', torre_vigia: 'lookout_tower', velero: 'sailboat',
    pesquero: 'fishing_boat', carguero: 'cargo_ship', crucero: 'cruise_ship', boya: 'buoy', ambulancia: 'ambulance', bomberos: 'fire_truck',
    policia: 'police_car', taxi: 'taxi', furgoneta: 'delivery_van', camion_basura: 'garbage_truck', tractor: 'tractor', coche_carreras: 'race_car',
    camion: 'truck', cono: 'traffic_cone', locomotora: 'steam_locomotive', tranvia: 'tram', tren_bala: 'bullet_train', catapulta: 'catapult',
    trebuchet: 'trebuchet', bandera: 'flag', puerta_castillo: 'castle_gate',
  },
  facade: { nada: 'none', reloj: 'clock' },
} as const;

/** A design from the first catalog, in today's ids; anything else unchanged. */
export function migrateDesign<T extends { base?: unknown; emblem?: unknown; facade?: unknown }>(d: T): T {
  const map = (table: Record<string, string>, v: unknown) => (typeof v === 'string' && Object.hasOwn(table, v) ? table[v] : v);
  return { ...d, base: map(OLD_IDS.base, d.base), emblem: map(OLD_IDS.emblem, d.emblem), facade: map(OLD_IDS.facade, d.facade) };
}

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
