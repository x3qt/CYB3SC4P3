import { scanProjection } from '../src/scan.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Box3, BoxGeometry, Mesh, Vector2, Vector3 } from 'three';
import { buildCollisionEdges, createCollisionIndex } from '../src/collision.js';
import { sectionBounds, latLonToXY, isOpenPosition } from '../src/grid.js';
import { createMapLoader, generateMapData } from '../src/maps.js';
import { moveTransport } from '../src/navigation.js';
import { movementDelta, drainBuffer, bufferPercent, simulationStep } from '../src/player.js';
import { createWallParticles, updateWallParticles } from '../src/effects.js';
import { advancePatrol } from '../src/surveillance.js';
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

function roadPoints(tile, wayId) {
  const { elements } = JSON.parse(readFileSync(new URL(`../public/maps/${tile}.json`, import.meta.url)));
  const road = elements.find((el) => el.type === 'way' && el.id === wayId);
  return road.nodes.map((id) => {
    const { lat, lon } = elements.find((el) => el.type === 'node' && el.id === id);
    const { x, y } = latLonToXY(lat, lon);
    return new Vector3(x, 0, y);
  });
}

test('a transport on a real road turns back at a locked sector and can cross once open', () => {
  const points = roadPoints('-1,-1', 25229915);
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

test('a near-boundary node never advances the transport into two locked targets', () => {
  const points = roadPoints('0,0', 104193536);
  const sections = [sectionBounds(0, 0)];
  const car = {
    position: points[30].clone(),
    rotation: {},
    userData: { road: { points }, currentIndex: 30, dir: -1, speed: 1.01, bounceVelocity: new Vector3() },
  };
  assert.ok(!isOpenPosition(points[29], sections) && !isOpenPosition(points[28], sections));
  for (let step = 0; step < 25; step++) {
    moveTransport(car, sections, 0);
    assert.ok(isOpenPosition(car.position, sections));
    assert.ok(isOpenPosition(points[car.userData.currentIndex], sections));
  }
  assert.equal(car.userData.dir, 1);
  assert.ok(car.userData.currentIndex >= 31);
});

test('a returning skimmer reaches its waypoint around the locked corner of the first three sectors', () => {
  const sections = [sectionBounds(0, 0), sectionBounds(0, -1), sectionBounds(-1, -1)];
  const start = new Vector3(-120, 88, 350);
  const goal = new Vector3(629.808345, 88, -534.336);
  const patrol = { route: [start, goal], waypoint: 1 };
  const airplane = { position: start.clone(), rotation: {}, userData: { surveillance: patrol } };
  for (let i = 0; i < 3600 && patrol.waypoint === 1; i++) {
    const before = airplane.position.clone();
    advancePatrol(airplane, sections, simulationStep);
    assert.ok(isOpenPosition(airplane.position, sections));
    assert.ok(airplane.position.distanceTo(before) <= 30 * simulationStep + 1e-8);
  }
  assert.equal(patrol.waypoint, 0);
  assert.ok(airplane.position.equals(goal));
});

test('wall particles fade with distance to the nearest wall surface, even far from the origin', () => {
  const wall = new Mesh(new BoxGeometry(800, 300, 5));
  wall.position.set(1200, 150, 700);
  wall.userData.box = new Box3().setFromObject(wall);
  const particles = createWallParticles(wall, 'x');
  assert.equal(particles.material.transparent, true);
  assert.equal(particles.material.depthWrite, false);
  for (const [z, opacity] of [
    [702.5, 0.8],
    [802.5, 0.4],
    [1002.5, 0.2],
  ]) {
    updateWallParticles(particles, new Vector3(1550, 4, z), simulationStep);
    assert.equal(particles.material.opacity, opacity);
  }
});

test('street layers batch separate roads without adding a connecting segment', () => {
  const loader = createMapLoader({
    cyberpunkColors: [0xff0000],
    useGeneratedMap: true,
    disposeObjects: () => {},
  });
  const elements = [0, 1, 2, 3].map((id) => ({ type: 'node', id, lat: 53.891, lon: 27.55 + id * 0.001 }));
  for (const nodes of [
    [0, 1],
    [2, 3],
  ])
    elements.push({ type: 'way', nodes, tags: { highway: 'residential' } });
  const section = loader.buildMapSection(0, 0, sectionBounds(0, 0).box, { elements });
  assert.equal(section.roads.length, 2);
  assert.equal(section.group.children.length, 1);
  const { position, uv } = section.group.children[0].geometry.attributes;
  assert.equal(position.count, 12);
  for (const start of [0, 6]) {
    assert.equal(uv.getY(start), 0);
    assert.ok(uv.getY(start + 2) > 0);
    const road = section.roads[start / 6];
    for (let i = 0; i < 6; i++) {
      const expected = road.points[[0, 0, 1, 0, 1, 1][i]];
      const actual = new Vector3().fromBufferAttribute(position, start + i);
      assert.ok(Math.abs(actual.distanceTo(expected) - 3.2) < 0.001);
    }
  }
});

test('Scan keeps the city north-up and respects the HUD margins', () => {
  const box = new Box3(new Vector3(-200, 0, -200), new Vector3(200, 300, 200));
  const project = scanProjection(box, 800, 540, 100, 40);
  assert.deepEqual(project(box.max), { x: 200, y: 100 });
  assert.deepEqual(project(box.min), { x: 600, y: 500 });
  assert.deepEqual(project(new Vector3()), { x: 400, y: 300 });
});
