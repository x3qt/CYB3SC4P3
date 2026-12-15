import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Box3, Vector2, Vector3 } from 'three';
import { buildCollisionEdges, createCollisionIndex } from '../src/collision.js';
import { sectionBounds, latLonToXY, isOpenPosition } from '../src/grid.js';
import { createMapLoader, generateMapData } from '../src/maps.js';
import { moveTransport } from '../src/navigation.js';
import { movementDelta, drainBuffer, bufferPercent, simulationStep } from '../src/player.js';
import { createSectorSync } from '../src/transition.js';

test('sector sync remains paused through load and setup errors, then commits once', async () => {
  const events = [];
  let retry;
  let attempts = 0;
  const start = createSectorSync({
    load: async (x, z) => {
      assert.deepEqual([x, z], [1, 0]);
      if (++attempts === 1) throw Error('offline');
      return { x, z };
    },
    prepare: (section) => {
      if (attempts === 2) throw Error('no vault site');
      return section;
    },
    commit: (section) => events.push(section),
    pause: (paused) => events.push(paused),
    showLoading: () => () => events.push('stop'),
    showFailure: (error, again) => {
      events.push(error.message);
      retry = again;
    },
  });
  await start(1, 0);
  await start(1, 0);
  const oldRetry = retry;
  await oldRetry();
  await oldRetry();
  assert.deepEqual(events, [true, 'offline', 'stop', 'no vault site', 'stop']);
  await retry();
  assert.equal(attempts, 3);
  assert.deepEqual(events.slice(-3), ['stop', { x: 1, z: 0 }, false]);
});

test('keyboard movement is capped and a partial stick retains its magnitude', () => {
  for (const [keys, stick, speed] of [
    [{ w: true }, 0, 1],
    [{ w: true, d: true }, 0, 1],
    [{ a: true, d: true }, 0, 0],
    [{ w: true }, 0.5, 0.5],
  ]) {
    const delta = movementDelta(0, keys, new Vector2(stick, 0), 1);
    assert.ok(Math.abs(delta.length() - speed) < 1e-10);
  }
});

test('horizontal movement only depends on yaw, including when aiming vertically', () => {
  for (const yaw of [0, 0.273, Math.PI / 2, Math.PI]) {
    const forward = movementDelta(yaw, { w: true }, new Vector2(), 1);
    const right = movementDelta(yaw, { d: true }, new Vector2(), 1);
    assert.ok(forward.distanceTo(new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))) < 1e-10);
    assert.ok(Math.abs(forward.dot(right)) < 1e-10);
  }
});

test('Hack reserves zero for depletion and drains twice as fast while moving', () => {
  const remaining = drainBuffer(0.03, false, simulationStep);
  assert.equal(bufferPercent(remaining), 1);
  assert.equal(drainBuffer(remaining, false, simulationStep), 0);
  assert.equal(bufferPercent(drainBuffer(0.03, true, simulationStep)), 0);
});

test('a transport on a real road turns back at a locked sector and can cross once open', () => {
  const { elements } = JSON.parse(readFileSync(new URL('../public/maps/-1,-1.json', import.meta.url)));
  const road = elements.find((el) => el.type === 'way' && el.id === 25229915);
  const points = road.nodes.map((id) => {
    const { lat, lon } = elements.find((el) => el.type === 'node' && el.id === id);
    const { x, y } = latLonToXY(lat, lon);
    return new Vector3(x, 0, y);
  });
  const sections = [sectionBounds(0, 0), sectionBounds(0, -1), sectionBounds(-1, -1)];
  const car = () => ({
    position: points[1].clone(),
    rotation: {},
    userData: { road: { points }, currentIndex: 1, dir: -1, speed: 1, bounceVelocity: new Vector3() },
  });
  const blocked = car();
  for (let i = 0; i < 140; i++) {
    moveTransport(blocked, sections, 0);
    assert.ok(isOpenPosition(blocked.position, sections));
  }
  assert.equal(blocked.userData.dir, 1);
  assert.ok(blocked.position.z < -5);
  sections.push(sectionBounds(-1, 0));
  const allowed = car();
  for (let i = 0; i < 130; i++) moveTransport(allowed, sections, 0);
  assert.ok(allowed.position.z > 0);
});

test('swept movement stops at the wall and keeps the tangential component', () => {
  const index = createCollisionIndex();
  const box = new Box3(new Vector3(0, 0, 0), new Vector3(10, 10, 10));
  const collisionEdges = buildCollisionEdges([
    { x: 0, z: 0 },
    { x: 10, z: 0 },
    { x: 10, z: 10 },
    { x: 0, z: 10 },
  ]);
  index.rebuildBuildingIndex([{ userData: { box, collisionEdges } }]);
  const end = index.checkBuildingCollisions(new Vector3(-2, 4, 2), new Vector3(3, 4, 6), 0.25);
  assert.ok(end.x <= -0.25 && end.x > -0.251);
  assert.equal(end.z, 6);
});

test('offline sectors are deterministic and build actual Three.js meshes', async () => {
  const bounds = sectionBounds(0, 0);
  assert.deepEqual(generateMapData(0, 0, bounds), generateMapData(0, 0, bounds));
  const loader = createMapLoader({
    cyberpunkColors: [0xffffff],
    useGeneratedMap: true,
    disposeObjects: () => {},
  });
  const section = await loader.loadMapSection(0, 0);
  assert.ok(section.buildings.length && section.roads.length);
  assert.ok(
    section.buildings.every((building) => building.isMesh && building.userData.collisionEdges.length === 4),
  );
});
