/** Inspector: repertorio, objetos y destino salen de lo recibido; pedir los pasos no manda un gesto y el modo local no reetiqueta un fotograma autónomo. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium, expect, type WebSocketRoute } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { createWorld, projectWorld } from '../src/world/index.js';
import { destinationLink, inheritedAndLearned } from '../src/client/inspector-view.js';
import type { PersonView } from '../src/shared/types.js';
import type { TechnologyRecipe } from '../src/shared/technology.js';

function catalogFixture() {
  const world = projectWorld(createWorld(51926)), technology = world.technology!;
  technology.dynamics.recipes = 400;
  Object.assign(technology.dynamics, { products: 1, importedMass: 1000, productMass: 1000, residueMass: 0, massError: 0 });
  technology.knowledge = [{ actorId: 's', recipeIds: ['recipe-cold'] }];
  technology.items = [{ id: 'held-product', ownerId: 's', x: 16, y: 12, recipeId: 'recipe-cold', mass: 1000, generation: 1,
    capacities: { cutting: 0, storage: .2, insulation: 0, cultivation: 0, binding: 0, abrasion: 0 } }];
  technology.recipes = [];
  return world;
}

// V34: la prueba «catalogue counts discoveries globally…» ejercitaba `technologyPane` (catálogo `technology.dynamics`, ~14 ceros en V23),
// borrado de Oficios. Su cobertura V23 vive en tests/v34-ui-datos.test.ts y tests/tecnica-view.test.ts.

test('remembered identity, received details and carried objects are distinct facts', () => {
  const world = catalogFixture(), person = world.people.find(person => person.id === 's')!;
  let kit = inheritedAndLearned(person, world).kit;
  assert.match(kit, /Procedimientos que recuerda/); assert.match(kit, /Procedimiento recipe-cold/);
  assert.match(kit, /Detalles fuera de esta vista/); assert.doesNotMatch(kit, /data-recipe=/);
  world.technology!.knowledge = [{ actorId: 's', recipeIds: [] }];
  kit = inheritedAndLearned(person, world).kit;
  assert.match(kit, /No recuerda ningún procedimiento ahora/); assert.match(kit, /Objetos que lleva/);
  assert.match(kit, /Llevar un objeto no implica recordar cómo se fabrica/);
  // T036(h): el repertorio salió del `state` y llega con `{type:'persona'}`. Mientras no ha llegado
  // la ficha lo dice («cargando»), que no es lo mismo que «no recuerda ninguno»: ausencia ≠ vacío.
  for (const knowledge of [undefined, [{ actorId: 'other', recipeIds: [] }]]) {
    world.technology!.knowledge = knowledge;
    kit = inheritedAndLearned(person, world).kit;
    assert.match(kit, /Cargando su repertorio/);
    assert.doesNotMatch(kit, /No recuerda ningún procedimiento ahora/);
  }
  // Con la respuesta del servidor en la mano, el repertorio manda sobre lo que trajera el `state`.
  kit = inheritedAndLearned(person, world, ['recipe-cold']).kit;
  assert.match(kit, /Procedimiento recipe-cold/); assert.doesNotMatch(kit, /Cargando su repertorio/);
  assert.doesNotMatch(inheritedAndLearned(person, world, []).kit, /Cargando su repertorio/);
  assert.match(inheritedAndLearned(person, world, []).kit, /No recuerda ningún procedimiento ahora/);
  world.technology!.knowledge = [{ actorId: 's', recipeIds: ['<img src=x onerror="bad()">'] }];
  kit = inheritedAndLearned(person, world).kit;
  assert.ok(!kit.includes('<img ') && kit.includes('&lt;img '));
});

test('catalogue metadata and personal learning refresh independently without commanding the world', { timeout: 30_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: partial catalogue, remembered identities and independent snapshot refresh not run.'); return; }
  const server = await createServer();
  await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 800 }, reducedMotion: 'reduce' });
    const received = catalogFixture(), preserved = JSON.stringify(received), messages: { type: string; id?: string }[] = [], errors: string[] = [];
    let socket: WebSocketRoute | undefined, current = structuredClone(received);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/session', route => route.fulfill({ json: { authenticated: true } }));
    await page.route('**/api/world**', route => route.fulfill({ json: received }));
    await page.route('**/api/gesture', route => { messages.push({ type: 'gesture' }); return route.fulfill({ status: 500 }); });
    await page.routeWebSocket(/\/ws(\?.*)?$/, ws => { socket = ws; ws.onMessage(message => messages.push(JSON.parse(String(message)))); });
    await page.goto(server.resolvedUrls!.local[0]!); await expect(page.locator('#connection-label')).toHaveText('En vivo');
    if (await page.locator('#letter-dialog').isVisible()) await page.getByRole('button', { name: 'Entrar al mundo' }).click();
    await page.locator('#inspector-tab-kit').click();
    const procedures = page.locator('[data-detail="procedures"]'), summary = procedures.locator('summary');
    await summary.click(); await expect(procedures).toContainText('Procedimiento recipe-cold');
    await expect(procedures.locator('[data-recipe]')).toHaveCount(0);
    const publish = () => { current.sequence++; socket!.send(JSON.stringify({ type: 'state', world: current })); };
    current.technology!.knowledge = [{ actorId: 's', recipeIds: [] }]; publish();
    await expect(procedures).toContainText('No recuerda ningún procedimiento ahora');
    current.technology!.knowledge = [{ actorId: 's', recipeIds: ['recipe-cold'] }]; publish();
    await expect(procedures).toContainText('Procedimiento recipe-cold');
    await summary.focus();
    current.technology!.recipes = [{ id: 'recipe-cold', name: 'Lámina que aprendió', generation: 1,
      program: { inputs: [{ source: 'raw', material: 'wood', mass: 1000 }], steps: [{ op: 'form', intensity: 1 }] },
      capacities: { cutting: 0, storage: .2, insulation: 0, cultivation: 0, binding: 0, abrasion: 0 },
      manufactured: 1, uses: 0, utility: 0, parents: [] } as unknown as TechnologyRecipe]; publish();
    const recipeLink = procedures.locator('[data-recipe="recipe-cold"]');
    await expect(recipeLink).toHaveText('Lámina que aprendió'); await expect(summary).toBeFocused();
    await recipeLink.click(); await expect(page.locator('#stats-tab-technology')).toHaveAttribute('aria-selected', 'true');
    // V34: el cuaderno legado de procedimientos («1 en esta vista», «Hay procedimientos descubiertos») salió de Oficios; la receta enfocada
    // desde la ficha sigue apareciendo como tarjeta y «Pedir los pasos» sigue viva.
    await expect(page.locator('.technology-recipe')).toHaveCount(1);
    // El enlace de la ficha abre la tarjeta enfocada (aquí el estado ya trae sus pasos, así que no hace falta pedirlos).
    await expect(page.locator('[data-detail="recipe-recipe-cold"] .process-steps li')).toBeVisible(); // el <details> está realmente abierto: la fila se ve
    await expect(page.locator('[data-detail="recipe-recipe-cold"] .process-steps li')).toContainText('Intensidad 1/4');
    await expect(page.locator('[data-oficios-alcance="mundo"]')).toBeVisible();
    // V34 (cobertura restaurada): un RESUMEN con id admitido por el servidor se abre desde la ficha del Inspector, la entrada pide los pasos por el
    // socket de verdad y, al llegar, se ven; una respuesta `null` dice «Pasos no disponibles» sin dejar un botón que no hace nada.
    const capacidades = { cutting: 0, storage: .2, insulation: 0, cultivation: 0, binding: 0, abrasion: 0 };
    const definicion = (id: string, intensidad: number): TechnologyRecipe => ({ id, name: `Lámina ${id}`, generation: 1, capacities: capacidades,
      program: { inputs: [{ source: 'raw', material: 'wood', mass: 1000 }], steps: [{ op: 'form', intensity: intensidad }] },
      signature: `${id}-fixture`, parents: [], inventorId: 's', tick: 0, x: 16, y: 12, novelty: 'program', uses: 0, utility: 0, manufactured: 0 } as unknown as TechnologyRecipe);
    const fichaDeS = async () => {
      if (!await page.locator('#population-drawer').isVisible()) await page.locator('#population-toggle').click();
      await page.locator('#focus-s').click(); await page.locator('#inspector-tab-kit').click();
      if (await procedures.getAttribute('open') === null) await summary.click();
    };
    current.technology!.knowledge = [{ actorId: 's', recipeIds: ['recipe-cold', 'recipe-31', 'recipe-32'] }];
    current.technology!.recipes = ['recipe-31', 'recipe-32'].map(id => ({ id, name: `Lámina ${id}`, generation: 1, capacities: capacidades })) as unknown as TechnologyRecipe[];
    publish();
    await fichaDeS();
    const peticiones = (id: string) => messages.filter(message => message.type === 'recipe' && message.id === id).length;
    await procedures.locator('[data-recipe="recipe-31"]').click();
    await expect.poll(() => peticiones('recipe-31')).toBe(1); // solicitud WebSocket real: `{ type: 'recipe', id }`
    const tarjeta31 = page.locator('[data-detail="recipe-recipe-31"]');
    await expect(tarjeta31).toContainText('Pidiendo los pasos');
    await expect(tarjeta31.getByRole('button', { name: 'Pedir los pasos' })).toHaveCount(0); // ya se pidieron: otro clic no haría nada
    socket!.send(JSON.stringify({ type: 'recipe', id: 'recipe-31', recipe: definicion('recipe-31', 2) }));
    await expect(tarjeta31.locator('.process-steps li')).toBeVisible();
    await expect(tarjeta31.locator('.process-steps li')).toContainText('Intensidad 2/4');
    await expect(tarjeta31).not.toContainText('Pidiendo los pasos');
    // Respuesta `null` (el servidor no tiene esos pasos): estado claro, sin botón muerto y sin una segunda petición.
    await fichaDeS();
    await procedures.locator('[data-recipe="recipe-32"]').click();
    await expect.poll(() => peticiones('recipe-32')).toBe(1);
    socket!.send(JSON.stringify({ type: 'recipe', id: 'recipe-32', recipe: null }));
    const tarjeta32 = page.locator('[data-detail="recipe-recipe-32"]');
    await expect(tarjeta32).toContainText('Pasos no disponibles');
    await expect(tarjeta32.getByRole('button', { name: 'Pedir los pasos' })).toHaveCount(0);
    assert.equal(peticiones('recipe-32'), 1); assert.equal(peticiones('recipe-31'), 1);
    // V34 (socket caído): una consulta que NO salió por un socket abierto no queda «pendiente» (no hay «Pidiendo los pasos…» eterno ni botón muerto);
    // el botón sigue vivo y, al volver el socket, la receta enfocada se consulta sola y recién entonces queda pendiente.
    current.technology!.knowledge = [{ actorId: 's', recipeIds: ['recipe-cold', 'recipe-31', 'recipe-32', 'recipe-33'] }];
    current.technology!.recipes = ['recipe-31', 'recipe-32', 'recipe-33'].map(id => ({ id, name: `Lámina ${id}`, generation: 1, capacities: capacidades })) as unknown as TechnologyRecipe[];
    publish();
    await fichaDeS();
    const enlace33 = procedures.locator('[data-recipe="recipe-33"]');
    await expect(enlace33).toBeVisible();
    await socket!.close();
    await expect(page.locator('#connection-label')).not.toHaveText('En vivo');
    await enlace33.click();
    const tarjeta33 = page.locator('[data-detail="recipe-recipe-33"]');
    await expect(tarjeta33).toBeVisible();
    await expect(tarjeta33.getByRole('button', { name: 'Pedir los pasos' })).toBeVisible();
    await expect(tarjeta33).not.toContainText('Pidiendo los pasos');
    assert.equal(peticiones('recipe-33'), 0, 'con el socket caído no salió ninguna petición');
    await expect(page.locator('#connection-label')).toHaveText('En vivo', { timeout: 15_000 });
    await expect.poll(() => peticiones('recipe-33'), { timeout: 15_000 }).toBe(1); // al volver el socket se retoma la consulta
    publish(); // el mundo de la reconexión es el de la fixture inicial: se vuelve a emitir el estado con las recetas de esta prueba
    await expect(tarjeta33).toContainText('Pidiendo los pasos');
    if (await tarjeta33.getAttribute('open') === null) await tarjeta33.locator('summary').click(); // la reconexión recreó la tarjeta (su catálogo de la fixture inicial no la traía)
    socket!.send(JSON.stringify({ type: 'recipe', id: 'recipe-33', recipe: definicion('recipe-33', 3) }));
    await expect(tarjeta33.locator('.process-steps li')).toBeVisible();
    await expect(tarjeta33.locator('.process-steps li')).toContainText('Intensidad 3/4');
    current.technology!.knowledge = [{ actorId: 's', recipeIds: ['recipe-cold'] }];
    current.technology!.recipes = []; publish(); // el catálogo deja de traer los nombres: la ficha vuelve a decir «Procedimiento recipe-cold»
    mkdirSync('artifacts', { recursive: true }); await page.screenshot({ path: 'artifacts/catalog-ui-partial.png' });
    if (!await page.locator('#population-drawer').isVisible()) await page.locator('#population-toggle').click(); await page.locator('#focus-s').click(); await page.locator('#inspector-tab-kit').click(); // S e I viven en Vidas
    if (await procedures.getAttribute('open') === null) await summary.click();
    await expect(procedures).toContainText('Procedimiento recipe-cold'); await expect(recipeLink).toHaveCount(0);
    await expect(procedures).not.toContainText('No recuerda ningún procedimiento ahora');
    await procedures.scrollIntoViewIfNeeded(); await page.screenshot({ path: 'artifacts/catalog-ui-memory.png' });
    current.technology!.knowledge = undefined; publish();
    await expect(procedures).toContainText('Cargando su repertorio');
    await expect(procedures).not.toContainText('No recuerda ningún procedimiento ahora');
    await page.setViewportSize({ width: 320, height: 568 });
    await summary.focus(); await expect(summary).toBeFocused();
    assert.deepEqual(await page.locator('#landscape').boundingBox(), { x: 0, y: 0, width: 320, height: 568 });
    assert.equal(messages.filter(message => message.type === 'gesture').length, 0);
    assert.equal(JSON.stringify(received), preserved); assert.deepEqual(errors, []);
    writeFileSync('artifacts/catalog-ui-controls.json', JSON.stringify({ totalDiscovered: 400, receivedDetails: 0,
      coldRememberedIdentityRetained: true, forgettingUpdatesWithoutPersonChanges: true, metadataRefreshUpdatesWithoutItemChanges: true,
      missingKnowledgeIsNotEmptyKnowledge: true, heldObjectDoesNotConferKnowledge: true, navigationGestures: 0,
      protocolVersion: received.version, mobileViewport: [320,568], errors }, null, 2) + '\n');
  } finally { await browser.close(); await server.close(); }
});

test('destination wording follows authoritative control state and never invents an acknowledgement', () => {
  const person = { target: { x: -3, y: 8 }, controlMode: 'auto' } as PersonView;
  assert.match(destinationLink(person), /Destino actual: -3, 8/);
  assert.match(destinationLink({ ...person, controlMode: undefined }), /Destino actual:/);
  assert.match(destinationLink({ ...person, controlMode: 'directed' }), /Destino de la tarea:/);
  assert.equal(destinationLink({ ...person, target: undefined }), '');
  assert.doesNotMatch(destinationLink(person), /recibido|confirmado/i);
  const unsafe = { ...person, target: { x: '" onclick="bad()', y: 8 } } as unknown as PersonView;
  assert.ok(!destinationLink(unsafe).includes('" onclick="'));
});

test('inspector destination changes with received intent; viewing, focusing and mobile controls send no gestures', { timeout: 30_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: inspector labels, camera navigation and no-gesture browser control not run.'); return; }
  const server = await createServer();
  await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce' });
    const received = projectWorld(createWorld(51926));
    received.people.find(person => person.id === 's')!.target = { x: 25, y: 8 };
    const original = JSON.stringify(received), messages: { type: string }[] = [], errors: string[] = [];
    let socket: WebSocketRoute | undefined;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/session', route => route.fulfill({ json: { authenticated: true } }));
    await page.route('**/api/world**', route => route.fulfill({ json: received }));
    await page.route('**/api/gesture', route => { messages.push({ type: 'gesture' }); return route.fulfill({ status: 500 }); });
    await page.routeWebSocket(/\/ws(\?.*)?$/, ws => { socket = ws; ws.onMessage(message => messages.push(JSON.parse(String(message)))); });
    await page.goto(server.resolvedUrls!.local[0]!);
    await expect(page.locator('#connection-label')).toHaveText('En vivo');
    if (await page.locator('#letter-dialog').isVisible()) await page.getByRole('button', { name: 'Entrar al mundo' }).click();
    const auto = page.getByRole('button', { name: 'Destino actual: 25, 8' });
    await expect(auto).toBeVisible(); await expect(auto).toHaveAttribute('title', 'Centrar la cámara en este destino');
    mkdirSync('artifacts', { recursive: true }); await page.screenshot({ path: 'artifacts/material-inspector-auto.png' });
    await auto.focus(); await page.keyboard.press('Enter');
    await expect(page.locator('.tile-biome')).toContainText('25, 8');
    await expect(page.locator('#person-controls')).toBeHidden();
    if (!await page.locator('#population-drawer').isVisible()) await page.locator('#population-toggle').click(); await page.locator('#focus-s').click(); // S e I viven en Vidas
    const directed = structuredClone(received); directed.sequence++;
    directed.people.find(person => person.id === 's')!.controlMode = 'directed';
    socket!.send(JSON.stringify({ type: 'state', world: directed }));
    await expect(page.getByRole('button', { name: 'Destino de la tarea: 25, 8' })).toBeVisible();
    await page.screenshot({ path: 'artifacts/material-inspector-directed.png' });
    await page.locator('#direct-toggle').click();
    // UI steering mode is only a local preference; it cannot relabel an autonomous snapshot.
    const autonomous = structuredClone(received); autonomous.sequence += 2;
    socket!.send(JSON.stringify({ type: 'state', world: autonomous }));
    await expect(auto).toBeVisible(); await expect(page.locator('#mode-indicator')).toContainText('Dirigir');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator('#task-toggle').click();
    await expect(page.getByRole('button', { name: 'Autonomía', exact: true })).toBeVisible();
    await page.locator('#task-toggle').click();
    await auto.focus(); await page.keyboard.press('Enter');
    await expect(page.locator('.tile-biome')).toContainText('25, 8');
    await expect(page.locator('#person-controls')).toBeHidden();
    assert.equal(messages.filter(message => message.type === 'gesture').length, 0);
    assert.equal(JSON.stringify(received), original); assert.deepEqual(errors, []);
    assert.deepEqual(await page.locator('#landscape').boundingBox(), { x: 0, y: 0, width: 320, height: 568 });
    writeFileSync('artifacts/material-inspector-controls.json', JSON.stringify({ protocolVersion: received.version, authoritativeModes: ['auto','directed','auto'],
      localSteeringDoesNotChangeIntent: true, navigationGestures: messages.filter(message => message.type === 'gesture').length,
      originalProjectionUnchanged: true, mobileViewport: [320,568], errors }, null, 2) + '\n');
  } finally { await browser.close(); await server.close(); }
});
