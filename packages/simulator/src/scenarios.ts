import type { SimContext } from './simulator.ts';

/**
 * "Primera semana": a new project on virgin land. Builds the landing, asks how
 * users should log in, a scout finds a community on the other side of the
 * river, and production catches fire once.
 *
 * Tiles are relative to the base centre. The base clearing has radius 5; the
 * camp sits at (-1, 1) and (0, 1). On the default map (seed 7) the nearest
 * stretch of east coast is at (36, 0): that's where the first port goes.
 */
export async function firstWeek(ctx: SimContext): Promise<void> {
  const { fact, wait, ask } = ctx;

  // A world just founded: the mothership lands first (about 5 s), then the work starts.
  fact('game:world_founded', { name: 'Demo', at: Date.now() });
  fact('game:clock', { day: 1 });
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: 0, z: 1 }, activity: 'En el campamento' });
  fact('game:agent_moved', { agentId: 'scout', role: 'scout', tile: { x: -1, z: 1 }, activity: 'En el campamento' });
  await wait(6000);

  // Landing
  fact('game:module_planned', { moduleId: 'landing', name: 'Landing', kind: 'web', tile: { x: -2, z: -2 } });
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: -2, z: -2 }, activity: 'Construyendo la landing' });
  for (const p of [15, 40, 70, 90]) {
    await wait(1800);
    fact('game:module_progress', { moduleId: 'landing', progress: p });
    fact('game:cost', { amountEur: 0.12 });
  }
  await wait(1500);
  fact('game:module_completed', { moduleId: 'landing' });

  // Auth, with a decision halfway
  fact('game:clock', { day: 2 });
  fact('game:module_planned', { moduleId: 'auth', name: 'Auth', kind: 'auth', tile: { x: 1, z: -2 } });
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: 1, z: -2 }, activity: 'Construyendo auth' });
  fact('game:agent_moved', { agentId: 'scout', role: 'scout', tile: { x: 4, z: 0 }, activity: 'Saliendo a explorar' });
  await wait(1500);
  fact('game:module_progress', { moduleId: 'auth', progress: 34 });
  fact('game:cost', { amountEur: 0.2 });
  const login = await ask({
    kind: 'build',
    moduleId: 'auth',
    question: '¿Cómo entran los usuarios?',
    recommended: 'magic',
    risk: 'Google añade un día de trabajo y una pantalla de consentimiento.',
    options: [
      { id: 'magic', label: 'Solo email (magic link)', detail: 'Lo más rápido · 0,30 €' },
      { id: 'google', label: 'Google + email', detail: 'Más fricción de setup · 0,80 €' },
      { id: 'later', label: 'Decidir más tarde', detail: 'El constructor sigue con otra cosa' },
    ],
  });
  if (login !== 'later') {
    for (const p of [61, 85]) {
      await wait(1800);
      fact('game:module_progress', { moduleId: 'auth', progress: p });
      fact('game:cost', { amountEur: login === 'google' ? 0.4 : 0.15 });
    }
    await wait(1200);
    fact('game:module_completed', { moduleId: 'auth' });
  }

  // The scout reaches the east coast
  fact('game:agent_moved', { agentId: 'scout', role: 'scout', tile: { x: 18, z: 0 }, activity: 'Explorando la costa' });
  await wait(2500);
  fact('game:territory_discovered', { territoryId: 'r-sideproject', name: 'r/SideProject', tile: { x: 18, z: 0 } });
  fact('game:cost', { amountEur: 0.1 });
  const reply = await ask({
    kind: 'conquest',
    territoryId: 'r-sideproject',
    question: 'Hilo pidiendo justo lo que hace tu producto. Borrador de respuesta listo.',
    recommended: 'send',
    risk: 'Nada sale sin tu aprobación.',
    options: [
      { id: 'send', label: 'Enviar el borrador' },
      { id: 'edit', label: 'Lo edito yo luego' },
      { id: 'discard', label: 'Descartar' },
    ],
  });
  if (reply === 'send') fact('game:cost', { amountEur: 0.02 });

  // Production catches fire
  fact('game:clock', { day: 3 });
  await wait(2000);
  fact('game:incident', { incidentId: 'inc-1', moduleId: 'landing', severity: 'critical', message: 'Errores 500 en la landing tras el último deploy' });
  fact('game:agent_moved', { agentId: 'watcher', role: 'watcher', tile: { x: -2, z: -3 }, activity: 'Vigilando la landing' });
  const fix = await ask({
    kind: 'defense',
    moduleId: 'landing',
    question: 'Errores 500 en la landing ×3 desde el último deploy',
    recommended: 'rollback',
    risk: 'El hotfix va sin tests.',
    options: [
      { id: 'rollback', label: 'Rollback al deploy anterior', detail: 'Seguro · ~2 min · 0,05 €' },
      { id: 'hotfix', label: 'Hotfix directo', detail: 'Rápido pero sin tests · 0,30 €' },
      { id: 'ignore', label: 'Ignorar 1 hora', detail: 'Puede ser tráfico raro' },
    ],
  });
  if (fix !== 'ignore') {
    await wait(2000);
    fact('game:cost', { amountEur: fix === 'hotfix' ? 0.3 : 0.05 });
    fact('game:incident_resolved', { incidentId: 'inc-1' });
  }

  // Next module
  fact('game:module_planned', { moduleId: 'api', name: 'API', kind: 'api', tile: { x: 2, z: 1 } });
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: 2, z: 1 }, activity: 'Construyendo la API' });
  for (const p of [20, 45]) {
    await wait(2000);
    fact('game:module_progress', { moduleId: 'api', progress: p });
    fact('game:cost', { amountEur: 0.25 });
  }
}

export const scenarios = { firstWeek } as const;
