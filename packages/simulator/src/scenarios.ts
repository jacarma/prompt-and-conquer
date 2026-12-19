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
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: 0, z: 1 }, activity: 'At the camp' });
  fact('game:agent_moved', { agentId: 'scout', role: 'scout', tile: { x: -1, z: 1 }, activity: 'At the camp' });
  await wait(6000);

  // Landing
  fact('game:module_planned', { moduleId: 'landing', name: 'Landing', kind: 'web', tile: { x: -2, z: -2 } });
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: -2, z: -2 }, activity: 'Building the landing page' });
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
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: 1, z: -2 }, activity: 'Building auth' });
  fact('game:agent_moved', { agentId: 'scout', role: 'scout', tile: { x: 4, z: 0 }, activity: 'Heading out to explore' });
  await wait(1500);
  fact('game:module_progress', { moduleId: 'auth', progress: 34 });
  fact('game:cost', { amountEur: 0.2 });
  const login = await ask({
    kind: 'build',
    moduleId: 'auth',
    question: 'How do users sign in?',
    recommended: 'magic',
    risk: 'Google adds a day of work and a consent screen.',
    options: [
      { id: 'magic', label: 'Email only (magic link)', detail: 'Fastest · €0.30' },
      { id: 'google', label: 'Google + email', detail: 'More setup friction · €0.80' },
      { id: 'later', label: 'Decide later', detail: 'The builder moves on to something else' },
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
  fact('game:agent_moved', { agentId: 'scout', role: 'scout', tile: { x: 18, z: 0 }, activity: 'Exploring the coast' });
  await wait(2500);
  fact('game:territory_discovered', { territoryId: 'r-sideproject', name: 'r/SideProject', tile: { x: 18, z: 0 } });
  fact('game:cost', { amountEur: 0.1 });
  const reply = await ask({
    kind: 'conquest',
    territoryId: 'r-sideproject',
    question: 'A thread asking for exactly what your product does. Draft reply ready.',
    recommended: 'send',
    risk: 'Nothing goes out without your approval.',
    options: [
      { id: 'send', label: 'Send the draft' },
      { id: 'edit', label: 'I\'ll edit it later' },
      { id: 'discard', label: 'Discard' },
    ],
  });
  if (reply === 'send') fact('game:cost', { amountEur: 0.02 });

  // Production catches fire
  fact('game:clock', { day: 3 });
  await wait(2000);
  fact('game:incident', { incidentId: 'inc-1', moduleId: 'landing', severity: 'critical', message: '500 errors on the landing page since the last deploy' });
  fact('game:agent_moved', { agentId: 'watcher', role: 'watcher', tile: { x: -2, z: -3 }, activity: 'Watching the landing page' });
  const fix = await ask({
    kind: 'defense',
    moduleId: 'landing',
    question: '500 errors on the landing page ×3 since the last deploy',
    recommended: 'rollback',
    risk: 'The hotfix goes out without tests.',
    options: [
      { id: 'rollback', label: 'Roll back to the previous deploy', detail: 'Safe · ~2 min · €0.05' },
      { id: 'hotfix', label: 'Straight hotfix', detail: 'Fast but no tests · €0.30' },
      { id: 'ignore', label: 'Ignore for 1 hour', detail: 'Could be odd traffic' },
    ],
  });
  if (fix !== 'ignore') {
    await wait(2000);
    fact('game:cost', { amountEur: fix === 'hotfix' ? 0.3 : 0.05 });
    fact('game:incident_resolved', { incidentId: 'inc-1' });
  }

  // Next module
  fact('game:module_planned', { moduleId: 'api', name: 'API', kind: 'api', tile: { x: 2, z: 1 } });
  fact('game:agent_moved', { agentId: 'builder', role: 'builder', tile: { x: 2, z: 1 }, activity: 'Building the API' });
  for (const p of [20, 45]) {
    await wait(2000);
    fact('game:module_progress', { moduleId: 'api', progress: p });
    fact('game:cost', { amountEur: 0.25 });
  }
}

export const scenarios = { firstWeek } as const;
